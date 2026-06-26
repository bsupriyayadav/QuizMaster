/**
 * Questions Data Management Layer Matrix
 * Provides a structured fallback architecture for local simulation environments 
 * and handles localized mutations separate from global memory tables.
 */

const QuestionsEngineStorageKey = "quizmaster_fallback_questions";

const QuestionsStorageManager = {
    /**
     * Extracts operational data arrays from local storage safely
     * @returns {Array} List of active question objects
     */
    getFallbackRegistry() {
        try {
            const rawData = localStorage.getItem(QuestionsEngineStorageKey);
            return rawData ? JSON.parse(rawData) : this.getSeedDefaults();
        } catch (e) {
            console.error("Storage Matrix Interface read collision:", e);
            return this.getSeedDefaults();
        }
    },

    /**
     * Commits operational question arrays back down to the browser disk profile
     * @param {Array} questionsArray 
     */
    saveToFallbackRegistry(questionsArray) {
        try {
            localStorage.setItem(QuestionsEngineStorageKey, JSON.stringify(questionsArray));
        } catch (e) {
            console.error("Storage Matrix Interface write boundary violation:", e);
        }
    },

    /**
     * Mock static template data used if the primary MySQL stream encounters packet dropping
     */
    getSeedDefaults() {
        return [
            {
                id: 101,
                question_text: "Which of the following is NOT a primitive data type in Java?",
                options: [
                    { id: "A", text: "int" },
                    { id: "B", text: "boolean" },
                    { id: "C", text: "String" },
                    { id: "D", text: "char" }
                ],
                correct_option: "C"
            }
        ];
    }
};

// Bind to explicit namespace window scopes to preserve compatibility with existing layout pages
window.QuestionsStorageManager = QuestionsStorageManager;
window.questions = QuestionsStorageManager.getFallbackRegistry();