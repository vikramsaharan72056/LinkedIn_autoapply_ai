import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { coverLetterPrompt } from './prompts/cover-letter.prompt';
import { resumeTailorPrompt } from './prompts/resume-tailor.prompt';
import { screeningQAPrompt } from './prompts/screening-qa.prompt';
import { followUpPrompt } from './prompts/follow-up.prompt';

export interface ResumeTailorResult {
  atsScore: number;
  missingKeywords: string[];
  keywordsToAdd: string[];
  bulletRewriteSuggestions: {
    original: string;
    rewritten: string;
    reason: string;
  }[];
  summaryRewrite: string;
  skillsToHighlight: string[];
  tailoredTitle: string;
}

export interface ScreeningQAResult {
  question: string;
  answer: string;
  confidence: number;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly client: OpenAI;
  private readonly model = 'gpt-4o'; // Fast, smart and supports long contexts

  constructor(private readonly configService: ConfigService) {
    this.client = new OpenAI({
      apiKey: this.configService.get<string>('OPENAI_API_KEY'),
    });
  }

  async generateCoverLetter(
    jobDescription: string,
    resume: string,
    companyName: string,
    role: string,
  ): Promise<string> {
    this.logger.log(`Generating cover letter for ${role} at ${companyName}`);

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'system',
          content: 'You are an expert career coach and professional writer.',
        },
        {
          role: 'user',
          content: coverLetterPrompt(jobDescription, resume, companyName, role),
        },
      ],
      temperature: 0.7,
    });

    return response.choices[0].message.content || '';
  }

  async tailorResume(
    jobDescription: string,
    resume: string,
  ): Promise<ResumeTailorResult> {
    this.logger.log('Tailoring resume for job');

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'system',
          content: 'You are a technical recruiter. Return ONLY valid JSON.',
        },
        {
          role: 'user',
          content: resumeTailorPrompt(jobDescription, resume),
        },
      ],
      response_format: { type: 'json_object' },
    });

    const content = response.choices[0].message.content || '{}';

    try {
      return JSON.parse(content) as ResumeTailorResult;
    } catch (err) {
      this.logger.error('Failed to parse resume tailor response', err);
      throw new Error('Invalid JSON from OpenAI for resume tailor');
    }
  }

  async generateScreeningAnswers(
    questions: string[],
    jobDescription: string,
    resume: string,
    companyName: string,
    role: string,
  ): Promise<ScreeningQAResult[]> {
    this.logger.log(`Generating answers for ${questions.length} screening questions`);

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'system',
          content: 'You are an expert at job applications. Provide concise, high-confidence answers to screening questions based on the resume. Return a JSON array of objects labeled "answers". Return ONLY valid JSON.',
        },
        {
          role: 'user',
          content: screeningQAPrompt(questions, jobDescription, resume, companyName, role),
        },
      ],
      response_format: { type: 'json_object' },
    });

    const content = response.choices[0].message.content || '{"answers": []}';

    try {
      const parsed = JSON.parse(content);
      return (parsed.answers || parsed) as ScreeningQAResult[];
    } catch (err) {
      this.logger.error('Failed to parse screening QA response', err);
      throw new Error('Invalid JSON from OpenAI for screening QA');
    }
  }

  async generateFollowUpMessage(
    candidateName: string,
    companyName: string,
    role: string,
    appliedDate: string,
    coverLetterSnippet: string,
  ): Promise<string> {
    this.logger.log(`Generating follow-up for ${role} at ${companyName}`);

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'system',
          content: 'You are a professional networking expert acting gracefully and persistently.',
        },
        {
          role: 'user',
          content: followUpPrompt(
            candidateName,
            companyName,
            role,
            appliedDate,
            coverLetterSnippet,
          ),
        },
      ],
    });

    return response.choices[0].message.content || '';
  }

  async checkJobMatch(
    jobDescription: string,
    targetTechStack: string[],
    targetRoles: string[],
  ): Promise<{ isMatch: boolean; matchScore: number; reason: string }> {
    const prompt = `
Analyze if this job is a strong match for a candidate with this tech stack:
${targetTechStack.join(', ')}

Target roles: ${targetRoles.join(', ')}

Job Description:
${jobDescription}

Return JSON:
{
  "isMatch": <boolean>,
  "matchScore": <0-100>,
  "reason": "<brief explanation>"
}
`;

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: 'system',
          content: 'You are a job matching specialist. Return ONLY valid JSON.',
        },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
    });

    const content = response.choices[0].message.content || '{}';

    try {
      return JSON.parse(content);
    } catch {
      return { isMatch: false, matchScore: 0, reason: 'Failed to parse response' };
    }
  }
}
