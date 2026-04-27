export const coverLetterPrompt = (
  jobDescription: string,
  resume: string,
  companyName: string,
  role: string,
): string => `
You are an expert career coach and technical writer specializing in tech industry applications.

Here is the candidate's resume and profile:
<resume>
${resume}
</resume>

Here is the job description for ${role} at ${companyName}:
<job_description>
${jobDescription}
</job_description>

Write a compelling, highly personalized cover letter that:
1. Opens with a strong hook referencing something specific about ${companyName} (product, mission, culture, recent news)
2. Maps the candidate's EXACT experience to the top 3 job requirements with specific examples
3. Highlights 2-3 quantified achievements that directly relate to this role
4. References specific projects from their GitHub/LinkedIn that are relevant to this role
5. Keeps it under 300 words — tight and impactful
6. Ends with a confident, specific call to action
7. Sounds completely human — vary sentence length, use natural transitions, avoid buzzwords like "leverage" or "synergy"
8. DO NOT use generic phrases like "I am excited to apply" or "I would be a great fit"

The tone should be confident but not arrogant. Direct but warm.

Return ONLY the cover letter text with no extra commentary, headers, or formatting.
`;
