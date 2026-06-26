// ======================================================================
// CORE SYSTEM IMPORTS & FRAMEWORKS REGISTRY
// ======================================================================
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path'); 

require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const app = express(); 

// --- MIDDLEWARE CONFIGURATIONS ---
app.use(cors());
app.use(bodyParser.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// --- DATABASE CONNECTION POOL CONFIGURATION ---
if (!process.env.DB_PASSWORD) {
    console.error("\n❌ CRITICAL SYSTEM STARTUP FAILURE:");
    console.error("DB_PASSWORD is completely missing from your environmental (.env) file.");
    console.error("Hardcoded plaintext fallback credentials have been deprecated for security compliance.");
    console.error("Execution terminated safely.\n");
    process.exit(1);
}

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD, 
    database: process.env.DB_NAME || 'quizmaster',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// ======================================================================
// CORE ROUTING REGISTRY
// ======================================================================

// Default Home Page Root Directive Route Fallback (Direct root tracking)
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ======================================================================
// AUTHENTICATION PIPELINE
// ======================================================================

// User Login (Handles both Admin and Student roles explicitly)
app.post('/api/auth/login', async (req, res) => {
    const { email, password, role } = req.body;
    try {
        const [rows] = await pool.execute(
            'SELECT user_id, full_name, email, password_hash, role_type, group_id FROM users WHERE email = ? AND role_type = ?',
            [email, role]
        );

        if (rows.length === 0) {
            return res.status(401).json({ error: "Invalid email credentials or role mismatch." });
        }

        const user = rows[0];
        
        if (password !== user.password_hash) {
            return res.status(401).json({ error: "Access denied. Invalid password signature." });
        }

        res.json({
            message: "Authentication handshake successful.",
            user: {
                id: user.user_id,
                name: user.full_name, 
                email: user.email,
                role: user.role_type,
                groupId: user.group_id // Passed to frontend to selectively load targeted quizzes
            }
        });
    } catch (err) {
        res.status(500).json({ error: "Database execution failure: " + err.message });
    }
});

// User Registration
app.post('/api/auth/register', async (req, res) => {
    const { name, email, password, role, groupId } = req.body;
    try {
        const [existing] = await pool.execute('SELECT user_id FROM users WHERE email = ?', [email]);
        if (existing.length > 0) {
            return res.status(400).json({ error: "An account with this email address already exists." });
        }

        const [result] = await pool.execute(
            'INSERT INTO users (full_name, email, password_hash, role_type, group_id) VALUES (?, ?, ?, ?, ?)',
            [name, email, password, role, groupId || null]
        );

        res.status(201).json({
            message: "Identity profile initialized successfully.",
            userId: result.insertId
        });
    } catch (err) {
        res.status(500).json({ error: "Database registration failure: " + err.message });
    }
});

// ======================================================================
// STUDENT QUIZ CONSUMPTION ENDPOINTS
// ======================================================================

// --- STEP B IMPLEMENTED: FETCH ACTIVE QUIZZES FILTERED BY CLASS GROUP ---
// Handles explicit cohorts while falling back to global quizzes if no group matches
app.get('/api/quizzes/available/:groupId', async (req, res) => {
    let { groupId } = req.params;
    
    // Normalize string parameters passed by front-end clients
    if (groupId === 'null' || groupId === 'undefined' || !groupId) {
        groupId = null;
    }

    try {
        const [quizzes] = await pool.execute(
            `SELECT quiz_id AS id, test_id_code AS code, title, subject, duration_minutes AS duration 
             FROM quizzes 
             WHERE quiz_status = "Active" AND (group_id = ? OR group_id IS NULL)`,
            [groupId]
        );
        res.json(quizzes);
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch class targeted catalog: " + err.message });
    }
});

// Fetch Live Examination Setup Bundle (Questions + Options)
app.get('/api/quizzes/join/:code', async (req, res) => {
    const { code } = req.params;
    try {
        const [quizRows] = await pool.execute(
            'SELECT quiz_id, title, subject, duration_minutes FROM quizzes WHERE test_id_code = ? AND quiz_status = "Active"',
            [code]
        );

        if (quizRows.length === 0) {
            return res.status(404).json({ error: "Target active assessment code could not be found." });
        }

        const quiz = quizRows[0];

        const [questions] = await pool.execute(
            'SELECT question_id, question_text FROM questions WHERE quiz_id = ?',
            [quiz.quiz_id]
        );

        const compiledQuestions = [];
        for (let q of questions) {
            const [options] = await pool.execute(
                'SELECT option_id, option_text FROM options WHERE question_id = ?',
                [q.question_id]
            );
            compiledQuestions.push({
                id: q.question_id,
                text: q.question_text,
                options: options.map(o => ({ id: o.option_id, text: o.option_text }))
            });
        }

        res.json({
            quizId: quiz.quiz_id,
            title: quiz.title,
            duration: quiz.duration_minutes,
            questions: compiledQuestions
        });
    } catch (err) {
        res.status(500).json({ error: "Error compiling exam layout bundle: " + err.message });
    }
});

// Evaluate and Persist Score Metrics
app.post('/api/quizzes/submit', async (req, res) => {
    const { quizId, userId, selections } = req.body; 
    
    if (!quizId || !userId || !selections) {
        return res.status(400).json({ error: "Required fields missing from evaluation payload parameters." });
    }

    try {
        const [userCheck] = await pool.execute(
            "SELECT user_id FROM users WHERE user_id = ? AND role_type = 'Student'", 
            [userId]
        );

        if (userCheck.length === 0) {
            return res.status(403).json({ error: "Access denied. Requesting identity is not an authorized student record." });
        }

        const [questionRows] = await pool.execute('SELECT question_id FROM questions WHERE quiz_id = ?', [quizId]);
        const totalQuestions = questionRows.length;

        let scoreEarned = 0;
        const entries = Object.entries(selections);

        for (const [qId, optId] of entries) {
            const [optRows] = await pool.execute(
                'SELECT is_correct FROM options WHERE option_id = ? AND question_id = ?',
                [optId, qId]
            );
            if (optRows.length > 0 && optRows[0].is_correct === 1) {
                scoreEarned++;
            }
        }

        const finalPercentage = totalQuestions > 0 ? ((scoreEarned / totalQuestions) * 100).toFixed(2) : 0.00;

        await pool.execute(
            'INSERT INTO user_attempts (user_id, quiz_id, score_obtained, total_questions, percentage_score) VALUES (?, ?, ?, ?, ?)',
            [userId, quizId, scoreEarned, totalQuestions, finalPercentage]
        );

        res.json({
            scoreEarned,
            totalQuestions,
            finalPercentage: parseFloat(finalPercentage)
        });
    } catch (err) {
        res.status(500).json({ error: "Failed to process evaluation metrics: " + err.message });
    }
});

// Fetch Student Specific Historic Results Performance Log
app.get('/api/student/history/:userId', async (req, res) => {
    const { userId } = req.params;
    try {
        const [rows] = await pool.execute(`
            SELECT a.attempt_id, q.title, q.subject, a.score_obtained, a.total_questions, a.percentage_score, a.attempted_at
            FROM user_attempts a
            JOIN quizzes q ON a.quiz_id = q.quiz_id
            WHERE a.user_id = ?
            ORDER BY a.attempted_at DESC
        `, [userId]);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch student record logs: " + err.message });
    }
});

// ======================================================================
// ADMINISTRATIVE CONSOLE MANAGEMENT ENDPOINTS (CRUD)
// ======================================================================

// Fetch Complete Global Student Array List
app.get('/api/admin/students', async (req, res) => {
    try {
        const [students] = await pool.execute(`
            SELECT u.user_id AS id, u.full_name AS name, u.email, 
                   COALESCE(CONCAT(g.class_name, ' - ', g.section_name), 'Unassigned') AS cohort
            FROM users u
            LEFT JOIN student_groups g ON u.group_id = g.group_id
            WHERE u.role_type = 'Student'
        `);
        res.json(students);
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch student records: " + err.message });
    }
});

app.get('/api/admin/students', async (req, res) => {

    try {

        const [students] = await pool.execute(`

            SELECT

                u.user_id,
                u.full_name,
                u.email,

                sg.class_name,
                sg.section_name,

                q.subject AS assigned_subject,

                ROUND(AVG(ua.percentage_score),2) AS avg_score

            FROM users u

            LEFT JOIN student_groups sg
                ON u.group_id = sg.group_id

            LEFT JOIN user_attempts ua
                ON ua.user_id = u.user_id

            LEFT JOIN quizzes q
                ON ua.quiz_id = q.quiz_id

            WHERE u.role_type='Student'

            GROUP BY
                u.user_id,
                u.full_name,
                u.email,
                sg.class_name,
                sg.section_name,
                q.subject

            ORDER BY u.full_name

        `);

        res.json(students);

    }

    catch(err){

        res.status(500).json({
            error:err.message
        });

    }

});

// Fetch Complete Quiz Catalog for Administrative View Table (Upgraded to expose target Group maps)
app.get('/api/admin/quizzes', async (req, res) => {
    try {
        const [quizzes] = await pool.execute(`
            SELECT q.quiz_id AS id, q.test_id_code AS code, q.title, q.subject, q.duration_minutes AS duration, q.quiz_status AS status, q.group_id AS groupId,
                   COUNT(DISTINCT k.question_id) AS total_questions
            FROM quizzes q
            LEFT JOIN questions k ON q.quiz_id = k.quiz_id
            GROUP BY q.quiz_id
            ORDER BY q.created_at DESC
        `);
        res.json(quizzes);
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch management logs: " + err.message });
    }
});

// Transaction-Safe Creation of Whole New Quizzes + Context Questions & Options (Upgraded with target Group IDs)
app.post('/api/admin/quizzes', async (req, res) => {
    const { code, title, subject, duration, status, groupId, questions } = req.body;
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const [quizRes] = await connection.execute(
            'INSERT INTO quizzes (test_id_code, title, subject, duration_minutes, quiz_status, group_id) VALUES (?, ?, ?, ?, ?, ?)',
            [code, title, subject, parseInt(duration) || 0, status || 'Draft', groupId || null]
        );
        const newQuizId = quizRes.insertId;

        if (questions && Array.isArray(questions)) {
            for (let q of questions) {
                const [qRes] = await connection.execute(
                    'INSERT INTO questions (quiz_id, question_text) VALUES (?, ?)',
                    [newQuizId, q.text]
                );
                const newQuestionId = qRes.insertId;

                if (q.options && Array.isArray(q.options)) {
                    for (let i = 0; i < q.options.length; i++) {
                        const isCorrectFlag = (parseInt(q.correctIndex) === i) ? 1 : 0;
                        await connection.execute(
                            'INSERT INTO options (question_id, option_text, is_correct) VALUES (?, ?, ?)',
                            [newQuestionId, q.options[i], isCorrectFlag]
                        );
                    }
                }
            }
        }

        await connection.commit();
        res.status(201).json({ message: "Quiz layout saved and securely synchronized.", quizId: newQuizId });
    } catch (err) {
        await connection.rollback();
        res.status(500).json({ error: "Transactional database write failure: " + err.message });
    } finally {
        connection.release();
    }
});

// Drop an Existing Quiz and its Cascade Tree Properties completely
app.delete('/api/admin/quizzes/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const [summary] = await pool.execute('DELETE FROM quizzes WHERE quiz_id = ?', [id]);
        if (summary.affectedRows === 0) {
            return res.status(404).json({ error: "Target quiz matrix could not be identified." });
        }
        res.json({ message: "Quiz structure deleted safely." });
    } catch (err) {
        res.status(500).json({ error: "Wipe operation execution aborted: " + err.message });
    }
});

// Fetch Overview Aggregation Data for Analytics Dashboard Metrics Card Boxes
app.get('/api/admin/metrics-summary', async (req, res) => {
    try {
        const [[studentsCount]] = await pool.execute("SELECT COUNT(*) AS total FROM users WHERE role_type = 'Student'");
        const [[quizzesCount]] = await pool.execute("SELECT COUNT(*) AS total FROM quizzes");
        const [[attemptsCount]] = await pool.execute("SELECT COUNT(*) AS total FROM user_attempts");
        const [[avgPerformance]] = await pool.execute("SELECT COALESCE(AVG(percentage_score), 0) AS average FROM user_attempts");

        res.json({
            totalStudents: studentsCount.total,
            totalQuizzes: quizzesCount.total,
            totalAttempts: attemptsCount.total,
            globalAverage: parseFloat(avgPerformance.average).toFixed(1)
        });
    } catch (err) {
        res.status(500).json({ error: "Failed to build live system metric aggregations: " + err.message });
    }
});
// ======================================================================
// ADMIN RESULTS API
// ======================================================================
app.get('/api/admin/results', async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT
                u.user_id,
                u.full_name,
                sg.class_name,
                sg.section_name,
                q.title,
                q.subject,
                ua.score_obtained,
                ua.total_questions,
                ua.percentage_score,
                ua.attempted_at
            FROM user_attempts ua
            INNER JOIN users u
                ON ua.user_id = u.user_id
            LEFT JOIN student_groups sg
                ON u.group_id = sg.group_id
            INNER JOIN quizzes q
                ON ua.quiz_id = q.quiz_id
            ORDER BY ua.attempted_at DESC
        `);

        res.json(rows);

    } catch (err) {
        console.error(err);
        res.status(500).json({
            error: "Failed to fetch examination results."
        });
    }
});
// ======================================================================
// ADMIN ANALYTICS API
// ======================================================================
app.get('/api/admin/analytics', async (req, res) => {
    try {

        const [[students]] = await pool.execute(`
            SELECT COUNT(*) total
            FROM users
            WHERE role_type='Student'
        `);

        const [[quizzes]] = await pool.execute(`
            SELECT COUNT(*) total
            FROM quizzes
        `);

        const [[average]] = await pool.execute(`
            SELECT ROUND(AVG(percentage_score),2) avgScore
            FROM user_attempts
        `);

        const [reports] = await pool.execute(`
            SELECT
                q.title,
                q.subject,
                COUNT(ua.attempt_id) participants,
                ROUND(AVG(ua.percentage_score),2) average,
                MAX(ua.attempted_at) completed
            FROM quizzes q
            LEFT JOIN user_attempts ua
                ON q.quiz_id=ua.quiz_id
            GROUP BY q.quiz_id
            ORDER BY completed DESC
        `);

        res.json({
            students: students.total,
            quizzes: quizzes.total,
            average: average.avgScore || 0,
            reports
        });

    } catch(err){

        res.status(500).json({
            error:err.message
        });

    }

});
app.get("/api/admin/performance", async (req,res)=>{

    try{

        const [rows]=await pool.execute(`
        SELECT
            sg.class_name,
            sg.section_name,
            ROUND(AVG(ua.percentage_score),2) average
        FROM user_attempts ua
        JOIN users u
            ON ua.user_id=u.user_id
        JOIN student_groups sg
            ON u.group_id=sg.group_id
        GROUP BY sg.class_name,sg.section_name
        ORDER BY sg.class_name,sg.section_name
        `);

        res.json(rows);

    }catch(err){

        res.status(500).json({
            error:err.message
        });

    }

});
// =======================================================
// ADMIN ANALYTICS
// =======================================================

app.get("/api/admin/analytics", async (req, res) => {
    try {

        // Dashboard cards
        const [[students]] = await pool.execute(`
            SELECT COUNT(*) AS total
            FROM users
            WHERE role_type='Student'
        `);

        const [[quizzes]] = await pool.execute(`
            SELECT COUNT(*) AS total
            FROM quizzes
        `);

        const [[average]] = await pool.execute(`
            SELECT ROUND(AVG(percentage_score),2) AS average
            FROM user_attempts
        `);

        // Recent reports
        const [reports] = await pool.execute(`
            SELECT
                q.title,
                MAX(ua.attempted_at) AS completed,
                COUNT(ua.attempt_id) AS participants,
                ROUND(AVG(ua.percentage_score),2) AS average
            FROM quizzes q
            LEFT JOIN user_attempts ua
                ON ua.quiz_id=q.quiz_id
            GROUP BY q.quiz_id
            ORDER BY completed DESC
        `);

        // Performance by Class
        const [classPerformance] = await pool.execute(`
            SELECT
                sg.class_name AS class,
                ROUND(AVG(ua.percentage_score),2) AS average
            FROM user_attempts ua
            JOIN users u
                ON ua.user_id=u.user_id
            LEFT JOIN student_groups sg
                ON u.group_id=sg.group_id
            GROUP BY sg.class_name
        `);

        // Performance by Subject
        const [subjectPerformance] = await pool.execute(`
            SELECT
                q.subject,
                ROUND(AVG(ua.percentage_score),2) AS average
            FROM user_attempts ua
            JOIN quizzes q
                ON ua.quiz_id=q.quiz_id
            GROUP BY q.subject
        `);

        res.json({
            students: students.total,
            quizzes: quizzes.total,
            average: average.average || 0,
            reports,
            classPerformance,
            subjectPerformance
        });

    } catch(err) {
        res.status(500).json({
            error: err.message
        });
    }
});
// Network port socket allocation configurations

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`\n==================================================`);
    console.log(`🎯 QuizMaster Pro Operational Matrix Online`);
    console.log(`🌐 Server Gateway Endpoint: http://localhost:${PORT}`);
    console.log(`==================================================\n`);
});