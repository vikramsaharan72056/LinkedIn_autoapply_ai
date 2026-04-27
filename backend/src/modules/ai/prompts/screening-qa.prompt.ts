export const screeningQAPrompt = (
  questions: string[],
  jobDescription: string,
  resume: string,
  companyName: string,
  role: string,
): string => `
You are helping a candidate answer job application screening questions for ${role} at ${companyName}.

The candidate's profile:
<resume>
${resume}
</resume>

The job description:
<job_description>
${jobDescription}
</job_description>

Answer the following screening questions based ONLY on what is in the candidate's profile.
Be honest — do not fabricate experience that doesn't exist. If experience is partial, frame it positively but accurately.
Answers should be concise (1-3 sentences for simple questions, up to 5 sentences for complex ones).
Sound natural and human. Match the tone to a professional but approachable candidate.

Questions:
${questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}

Return a JSON array of objects:
[
  {
    "question": "<exact question text>",
    "answer": "<your crafted answer>",
    "confidence": <1-10, how confident you are this answer is accurate based on the profile>
  }
]

Return ONLY valid JSON, no markdown, no extra text.
`;
