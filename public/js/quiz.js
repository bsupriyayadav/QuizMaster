// --- SYSTEM STATE CONFIGURATIONS ---
let questions = [];
let currentQuestion = 0;
let selectedAnswers = {}; // Map structure tracking option inputs: { questionId: optionId }
let quizId = null;        // Active unique database primary key row pointer
let timeLeft = 1800;      // Dynamic boundary counter tracking session runtime (defaults to 30 mins)
let countdownRef = null;  // Persistent reference handling the execution interval tracking clock

// --- EXTRACT TARGET PARAMETERS FROM URL ---
const urlParams = new URLSearchParams(window.location.search);
const quizCode = urlParams.get('code') || 'CS101'; // Target assessment token context

// Mock user session context identifier (Replace with your active user session token state management)
const currentUserId = localStorage.getItem("userId") || 1; 

// --- DOM ANCHORS ---
const questionElement = document.getElementById("question");
const optionsElement   = document.getElementById("options");
const questionCount   = document.getElementById("question-count");
const nextBtn         = document.getElementById("nextBtn");
const prevBtn         = document.getElementById("prevBtn");
const submitBtn       = document.getElementById("submitBtn");
const timer           = document.getElementById("timer");
const progressBar     = document.getElementById("progressBar");

// --- INITIALIZATION PIPELINE ---
async function initializeQuizStream() {
    if (questionElement) {
        questionElement.innerHTML = `<div style="padding:20px; text-align:center; color:var(--text-muted);">
            <i class="fas fa-spinner fa-spin" style="margin-right:8px; color:var(--primary);"></i> 
            Downloading live examination parameters...
        </div>`;
    }
    
    try {
        // Aligns with server.js endpoint routing parameter structure
        const response = await fetch(`/api/quizzes/join/${quizCode}`);
        if (!response.ok) throw new Error("Target active assessment code could not be found.");
        
        const quizMatrix = await response.json();
        
        // Aligned to match the explicit property keys returned by server.js
        quizId = quizMatrix.quizId; 
        questions = quizMatrix.questions || [];
        
        // Dynamically assign counter clocks from tracking limits parameters (convert minutes to seconds)
        const runtimeMinutes = quizMatrix.duration || 30;
        timeLeft = runtimeMinutes * 60;

        if (questions.length === 0) {
            throw new Error("The selected quiz template does not contain active question entries.");
        }

        currentQuestion = 0;
        renderActiveQuestionCard();
        startTimerEngine();
        
    } catch (err) {
        console.error("Quiz bootstrap initialization dropped:", err);
        if (questionElement) {
            questionElement.innerHTML = `<div style="padding:20px; color:var(--danger); font-weight:600; text-align:center;">
                <i class="fas fa-exclamation-triangle" style="margin-right:8px;"></i> 
                Initialization Error: ${err.message}
            </div>`;
        }
    }
}

// --- VISUAL RENDER ENGINE ---
function renderActiveQuestionCard() {
    if (!questions || questions.length === 0 || !questionElement || !optionsElement) return;

    const currentCard = questions[currentQuestion];
    
    questionElement.innerHTML = "";
    optionsElement.innerHTML = "";

    const questionTextNode = document.createElement("p");
    questionTextNode.style.fontSize = "1.1rem";
    questionTextNode.style.fontWeight = "500";
    questionTextNode.style.lineHeight = "1.6";
    // Aligns with the 'text' key populated by the backend map function
    questionTextNode.innerText = `${currentQuestion + 1}. ${currentCard.text}`; 
    questionElement.appendChild(questionTextNode);

    const optionsArray = currentCard.options || [];

    optionsArray.forEach(option => {
        const optionWrapper = document.createElement("div");
        optionWrapper.className = "option-wrapper-card";
        
        optionWrapper.style.display = "flex";
        optionWrapper.style.alignItems = "center";
        optionWrapper.style.padding = "14px 18px";
        optionWrapper.style.margin = "12px 0";
        optionWrapper.style.border = "1px solid var(--border, #e2e8f0)";
        optionWrapper.style.borderRadius = "8px";
        optionWrapper.style.cursor = "pointer";
        optionWrapper.style.transition = "all 0.2s ease";
        optionWrapper.style.backgroundColor = "#ffffff";

        const inputRadio = document.createElement("input");
        inputRadio.type = "radio";
        inputRadio.name = `question_${currentCard.id}`;
        inputRadio.value = option.id; // Correctly targets option_id
        inputRadio.style.marginRight = "14px";
        inputRadio.style.accentColor = "var(--primary)";

        const activeQuestionKey = currentCard.id;
        if (selectedAnswers[activeQuestionKey] === inputRadio.value) {
            inputRadio.checked = true;
            optionWrapper.style.borderColor = "var(--primary)";
            optionWrapper.style.backgroundColor = "var(--sidebar-link-hover, #f0f7f9)";
        }

        const labelText = document.createElement("span");
        labelText.style.fontSize = "0.95rem";
        labelText.innerText = option.text; // Aligns with option_text mapped payload data

        optionWrapper.appendChild(inputRadio);
        optionWrapper.appendChild(labelText);

        optionWrapper.addEventListener("click", () => {
            inputRadio.checked = true;
            selectOptionAction(activeQuestionKey, inputRadio.value);
            
            const siblings = optionsElement.querySelectorAll(".option-wrapper-card");
            siblings.forEach(sib => {
                sib.style.borderColor = "var(--border, #e2e8f0)";
                sib.style.backgroundColor = "#ffffff";
            });
            optionWrapper.style.borderColor = "var(--primary)";
            optionWrapper.style.backgroundColor = "var(--sidebar-link-hover, #f0f7f9)";
        });

        optionsElement.appendChild(optionWrapper);
    });

    if (questionCount) {
        questionCount.innerText = `Question ${currentQuestion + 1} of ${questions.length}`;
    }
    
    if (prevBtn) prevBtn.disabled = (currentQuestion === 0);
    
    if (nextBtn && submitBtn) {
        if (currentQuestion === questions.length - 1) {
            nextBtn.style.display = "none";
            submitBtn.style.display = "inline-flex";
        } else {
            nextBtn.style.display = "inline-flex";
            submitBtn.style.display = "none";
        }
    }

    updateProgressBarTimeline();
}

function selectOptionAction(questionId, optionId) {
    selectedAnswers[questionId] = optionId;
}

function updateProgressBarTimeline() {
    if (!progressBar || questions.length === 0) return;
    const progressPercentage = ((currentQuestion + 1) / questions.length) * 100;
    progressBar.style.width = `${progressPercentage}%`;
}

// --- NAVIGATION HANDLERS ---
function stepToNextQuestion() {
    if (currentQuestion < questions.length - 1) {
        currentQuestion++;
        renderActiveQuestionCard();
    }
}

// --- TIMER CONTROLLER ENGINE ---
function startTimerEngine() {
    if (countdownRef) clearInterval(countdownRef);
    
    countdownRef = setInterval(() => {
        let minutes = Math.floor(timeLeft / 60);
        let seconds = timeLeft % 60;

        if (timer) {
            timer.innerHTML = `<i class=\"far fa-clock\"></i> Time Left: ${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
        }
        
        if (timeLeft <= 0) {
            clearInterval(countdownRef);
            alert("Time limit reached! Your inputs will be finalized and sent automatically.");
            executeFinalQuizSubmission();
        }
        timeLeft--;
    }, 1000);
}

// --- SUBMISSION HANDLER ---
async function executeFinalQuizSubmission() {
    if (countdownRef) clearInterval(countdownRef);

    // FIXED: Formulates exactly what app.post('/api/quizzes/submit') expects in req.body
    const quizPayload = {
        quizId: quizId,
        userId: parseInt(currentUserId),
        selections: selectedAnswers 
    };

    try {
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Processing...`;
        }

        // FIXED: Endpoint URL targets the functional route matching server.js configurations
        const response = await fetch('/api/quizzes/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(quizPayload)
        });

        const result = await response.json();

        if (response.ok) {
            // These structural metrics map directly to the response fields returned by your API
            localStorage.setItem("score", result.scoreEarned || "0");
            localStorage.setItem("total", result.totalQuestions || questions.length);
            localStorage.setItem("percentage", result.finalPercentage || "0");
            
            window.location.replace("result.html");
        } else {
            alert("Submission error from evaluation server: " + (result.error || "Execution broken."));
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `Submit Exam`;
            }
        }
    } catch (err) {
        console.error("Network communication exception dropped:", err);
        alert("Network Error: Verification link dropped or connection to evaluation server timed out. " + err.message);
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = `Submit Exam`;
        }
    }
}

// Attach event listeners safely
document.addEventListener("DOMContentLoaded", () => {
    if (nextBtn) nextBtn.addEventListener("click", stepToNextQuestion);
    if (prevBtn) prevBtn.addEventListener("click", () => {
        if (currentQuestion > 0) {
            currentQuestion--;
            renderActiveQuestionCard();
        }
    });
    if (submitBtn) submitBtn.addEventListener("click", () => {
        if (confirm("Are you sure you want to finalize your answers and complete this examination session?")) {
            executeFinalQuizSubmission();
        }
    });

    initializeQuizStream();
});