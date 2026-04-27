export const resumeTailorPrompt = (
  jobDescription: string,
  resume: string,
): string => `
You are an expert ATS optimization specialist and technical resume writer.

Analyze this job description and resume carefully, then provide strategic tailoring advice.

Job Description:
<job_description>
${jobDescription}
</job_description>

Current Resume:
<resume>
${resume}
</resume>

Return a JSON object with the following structure:
{
  "atsScore": <number 0-100, how well current resume matches JD>,
  "missingKeywords": [<top 5-8 keywords/skills from JD missing from resume>],
  "keywordsToAdd": [<keywords with context on where to add them>],
  "bulletRewriteSuggestions": [
    {
      "original": "<existing bullet point text>",
      "rewritten": "<improved version matching JD language>",
      "reason": "<why this rewrite improves ATS score>"
    }
  ],
  "summaryRewrite": "<rewritten professional summary optimized for this specific role>",
  "skillsToHighlight": [<skills from resume that match JD — list them prominently>],
  "tailoredTitle": "<suggested job title on resume to match JD>"
}

Return ONLY valid JSON, no markdown, no extra text.
`;
