import os

# User Profile Data
PROFILE = {
    "name": "Vikram Singh",
    "email": os.getenv("USER_EMAIL", "vikramsaharan72056@gmail.com"),
    "phone": "+91 9729172056",
    "location": "Ahmedabad, India",
    "current_ctc": "6 LPA",
    "expected_ctc": "9-12 LPA",
    "notice_period": "Immediate",
    "linkedin": "linkedin.com/in/vikram-singh-saharan",
    "github": "github.com/vikramsaharan72056",
    "portfolio": "vikramsaharan72056.github.io/portfolio-new",
    "open_to_relocate": "Yes",
    "years_of_experience": "3"
}

# Resume Paths
RESUME_FOLDER = "resumes"
RESUME_MAPPING = {
    "AI": os.path.join(RESUME_FOLDER, "AI_Resume.pdf"),
    "MERN": os.path.join(RESUME_FOLDER, "MERN_Resume.pdf"),
    "NodeJS": os.path.join(RESUME_FOLDER, "NodeJS_Resume.pdf"),
    "Frontend": os.path.join(RESUME_FOLDER, "Frontend_Resume.pdf"),
    "Default": os.path.join(RESUME_FOLDER, "Master_Resume.pdf")
}

# Playwright Settings
CHROME_PATH = None  # Use default Playwright chromium
USER_DATA_DIR = "playwright_session"

# Discovery Settings
SEARCH_KEYWORDS = ["Full Stack Engineer", "Node.js Developer", "React Developer", "AI Engineer"]
SEARCH_LOCATION = "India"
REMOTE_ONLY = True

# Logging
LOG_FILE = "applications_log.csv"
