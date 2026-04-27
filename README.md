# LinkedIn Easy Apply Automation

This system automates the LinkedIn "Easy Apply" process for Vikram Singh. It uses Playwright for browser automation and Claude API for tailoring content and selecting the appropriate resume.

## Features
- **Smart Resume Selection**: Automatically picks the best resume (AI, MERN, NodeJS, Frontend, or Master) based on the Job Description.
- **AI-Powered Tailoring**: Generates a 3-paragraph cover letter and a 5-line LinkedIn message to the recruiter using Claude 3.7 Sonnet.
- **Auto-Fill**: Fills common form fields (Salary, Experience, Notice Period, etc.) and handles standard Yes/No questions.
- **Human-in-the-loop**: Pauses for review, shows a screenshot of the filled form, and waits for terminal confirmation before submission.
- **Session Persistence**: Saves LinkedIn cookies so you only need to log in once.
- **Logging**: Keeps track of all applications in `applications_log.csv`.

## Setup

1. **Install Dependencies**:
   ```bash
   pip install playwright anthropic python-dotenv
   playwright install chromium
   ```

2. **Configure Environment**:
   - Create a `.env` file from `.env.example`.
   - Add your `ANTHROPIC_API_KEY`.
   - Update `USER_EMAIL` in `.env` or `config.py`.

3. **Prepare Resumes**:
   - Place your PDF resumes in the `/resumes` folder:
     - `Master_Resume.pdf`
     - `AI_Resume.pdf`
     - `MERN_Resume.pdf`
     - `NodeJS_Resume.pdf`
     - `Frontend_Resume.pdf`

4. **First Run (Login)**:
   - The first time you run the script, it will prompt you to log in to LinkedIn manually in the opened browser.
   - Once logged in, the session will be saved in the `playwright_session` folder.

## Usage

Run the script and paste a LinkedIn job URL when prompted:
```bash
python linkedin_auto_apply.py
```

## Config
Update `config.py` to change your profile data (Salary, Experience, etc.) or resume file names.
