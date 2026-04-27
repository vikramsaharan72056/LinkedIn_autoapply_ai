export const followUpPrompt = (
  candidateName: string,
  companyName: string,
  role: string,
  appliedDate: string,
  coverLetterSnippet: string,
): string => `
You are crafting a LinkedIn follow-up message for a job application.

Candidate: ${candidateName}
Applied for: ${role} at ${companyName}
Applied on: ${appliedDate}
Original cover letter opening: "${coverLetterSnippet}"

Write a short, professional LinkedIn follow-up message (max 3 sentences) that:
1. Reminds them of the application without being pushy
2. Adds one new value point not mentioned in the original cover letter
3. Ends with an open-ended question or offer
4. Feels warm and human, not templated
5. Does NOT say "I just wanted to follow up" or "I hope this message finds you well"

Return ONLY the message text, no subject line, no greeting needed (LinkedIn handles that).
`;
