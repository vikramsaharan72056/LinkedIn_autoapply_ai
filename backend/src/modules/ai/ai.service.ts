import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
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

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_LOCAL_MODEL = 'qwen2.5:7b';

/**
 * Every module that needs a model call goes through `complete()` / `completeJson()` so the model, retries and
 * error handling live in one place.
 *
 * Owner rule 2026-10-31: the system runs on this laptop only. The default provider is a local model served by
 * Ollama (LOCAL_LLM_URL, LOCAL_LLM_MODEL); the Anthropic API is used only when AI_PROVIDER=anthropic.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private client: Anthropic | null = null;
  private readonly model: string;
  readonly provider: 'local' | 'anthropic';
  readonly localUrl: string;
  readonly localModel: string;

  constructor(private readonly configService: ConfigService) {
    this.model =
      this.configService.get<string>('ANTHROPIC_MODEL') || DEFAULT_MODEL;
    this.provider = (this.configService.get<string>('AI_PROVIDER') || 'local').toLowerCase() === 'anthropic' ? 'anthropic' : 'local';
    this.localUrl = (this.configService.get<string>('LOCAL_LLM_URL') || 'http://127.0.0.1:11434').replace(/\/$/, '');
    this.localModel = this.configService.get<string>('LOCAL_LLM_MODEL') || DEFAULT_LOCAL_MODEL;
  }

  isLocal(): boolean {
    return this.provider === 'local';
  }

  /** Anthropic API configured and chosen (AI_PROVIDER=anthropic). The local model never counts here. */
  isConfigured(): boolean {
    return this.provider === 'anthropic' && !!this.configService.get<string>('ANTHROPIC_API_KEY');
  }

  /** Whether the local model answers: Ollama is up and the model is pulled. */
  async localStatus(): Promise<{ up: boolean; model: string; pulled: boolean; models: string[]; error?: string }> {
    try {
      const res = await fetch(`${this.localUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
      const body: any = await res.json();
      const models: string[] = (body?.models || []).map((m: any) => String(m.name));
      const want = this.localModel.includes(':') ? this.localModel : `${this.localModel}:latest`;
      return { up: true, model: this.localModel, pulled: models.includes(want), models };
    } catch (err: any) {
      return { up: false, model: this.localModel, pulled: false, models: [], error: String(err?.message || err) };
    }
  }

  private async localChat(prompt: string, opts: { system?: string; maxTokens?: number; temperature?: number; json?: boolean }, retry = 0): Promise<string> {
    try {
      return await this.localChatOnce(prompt, opts, retry);
    } catch (err: any) {
      // Ollama aborts a looping answer ("token repeat limit reached", seen on the 2026-11-10 post draft): one more
      // try with a stronger repeat penalty and a little more randomness usually gets a clean answer.
      if (retry < 1 && /repeat limit/i.test(String(err?.message))) return this.localChat(prompt, opts, retry + 1);
      throw err;
    }
  }

  private async localChatOnce(prompt: string, opts: { system?: string; maxTokens?: number; temperature?: number; json?: boolean }, retry: number): Promise<string> {
    const res = await fetch(`${this.localUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(180000),
      body: JSON.stringify({
        model: this.localModel,
        stream: false,
        ...(opts.json ? { format: 'json' } : {}),
        options: { temperature: Math.min(1, (opts.temperature ?? 0.3) + retry * 0.2), repeat_penalty: retry ? 1.18 : 1.1, num_predict: opts.maxTokens ?? 1024, num_ctx: 8192 },
        messages: [...(opts.system ? [{ role: 'system', content: opts.system }] : []), { role: 'user', content: prompt }],
      }),
    }).catch((err: any) => {
      throw new Error(`Local model unreachable at ${this.localUrl} (${err?.message || err}). Is Ollama running?`);
    });
    if (!res.ok) throw new Error(`Local model error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body: any = await res.json();
    return String(body?.message?.content || '').trim();
  }

  private getClient(): Anthropic {
    if (!this.client) {
      const apiKey = this.configService.get<string>('ANTHROPIC_API_KEY');
      if (!apiKey) {
        throw new Error(
          'ANTHROPIC_API_KEY is not set. Add it to backend/.env or use Claude Desktop assessment mode.',
        );
      }
      this.client = new Anthropic({ apiKey });
    }
    return this.client;
  }

  /** Plain text completion. */
  async complete(
    prompt: string,
    opts: {
      system?: string;
      maxTokens?: number;
      temperature?: number;
      model?: string;
    } = {},
  ): Promise<string> {
    if (this.isLocal()) return this.localChat(prompt, opts);
    const client = this.getClient();
    const response = await client.messages.create({
      model: opts.model || this.model,
      max_tokens: opts.maxTokens ?? 1024,
      temperature: opts.temperature ?? 0.3,
      system: opts.system,
      messages: [{ role: 'user', content: prompt }],
    });
    return response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
  }

  /**
   * JSON completion. Pre-fills the assistant turn with "{" so the model
   * returns a bare object, then parses it. Falls back to extracting the first
   * {...} block if the model wrapped the output in prose or a code fence.
   */
  async completeJson<T = any>(
    prompt: string,
    opts: {
      system?: string;
      maxTokens?: number;
      temperature?: number;
      model?: string;
    } = {},
  ): Promise<T> {
    if (this.isLocal()) {
      const text = await this.localChat(prompt, { ...opts, maxTokens: opts.maxTokens ?? 2048, temperature: opts.temperature ?? 0.2, json: true, system: (opts.system ? opts.system + '\n' : '') + 'Respond with a single valid JSON object and nothing else.' });
      return AiService.parseJson<T>(text);
    }
    const client = this.getClient();
    const response = await client.messages.create({
      model: opts.model || this.model,
      max_tokens: opts.maxTokens ?? 4096,
      temperature: opts.temperature ?? 0.2,
      system:
        (opts.system ? opts.system + '\n' : '') +
        'Respond with a single valid JSON object and nothing else.',
      messages: [
        { role: 'user', content: prompt },
        { role: 'assistant', content: '{' },
      ],
    });
    const text =
      '{' +
      response.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
    return AiService.parseJson<T>(text);
  }

  static parseJson<T = any>(text: string): T {
    const cleaned = text
      .replace(/^```(?:json)?/im, '')
      .replace(/```\s*$/m, '')
      .trim();
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start >= 0 && end > start) {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      }
      throw new Error('Model did not return valid JSON');
    }
  }

  // ---------------------------------------------------------------------
  // Legacy helpers used by the URL pipeline and follow-ups
  // ---------------------------------------------------------------------

  async generateCoverLetter(
    jobDescription: string,
    resume: string,
    companyName: string,
    role: string,
  ): Promise<string> {
    this.logger.log(`Generating cover letter for ${role} at ${companyName}`);
    return this.complete(
      coverLetterPrompt(jobDescription, resume, companyName, role),
      {
        system: 'You are an expert career coach and professional writer.',
        temperature: 0.7,
        maxTokens: 1200,
      },
    );
  }

  async tailorResume(
    jobDescription: string,
    resume: string,
  ): Promise<ResumeTailorResult> {
    this.logger.log('Tailoring resume for job');
    return this.completeJson<ResumeTailorResult>(
      resumeTailorPrompt(jobDescription, resume),
      { system: 'You are a technical recruiter.' },
    );
  }

  async generateScreeningAnswers(
    questions: string[],
    jobDescription: string,
    resume: string,
    companyName: string,
    role: string,
  ): Promise<ScreeningQAResult[]> {
    const parsed = await this.completeJson<{ answers: ScreeningQAResult[] }>(
      screeningQAPrompt(questions, jobDescription, resume, companyName, role) +
        '\nWrap the array in an object: {"answers": [...]}',
      { system: 'You are an expert at job applications.' },
    );
    return parsed.answers || [];
  }

  async generateFollowUpMessage(
    candidateName: string,
    companyName: string,
    role: string,
    appliedDate: string,
    coverLetterSnippet: string,
  ): Promise<string> {
    return this.complete(
      followUpPrompt(
        candidateName,
        companyName,
        role,
        appliedDate,
        coverLetterSnippet,
      ),
      {
        system:
          'You are a professional networking expert acting gracefully and persistently.',
        temperature: 0.6,
        maxTokens: 400,
      },
    );
  }

  async checkJobMatch(
    jobDescription: string,
    targetTechStack: string[],
    targetRoles: string[],
  ): Promise<{ isMatch: boolean; matchScore: number; reason: string }> {
    const prompt = `Analyze if this job is a strong match for a candidate with this tech stack: ${targetTechStack.join(', ')}
Target roles: ${targetRoles.join(', ')}

Job Description:
${jobDescription}

Return JSON: {"isMatch": <boolean>, "matchScore": <0-100>, "reason": "<brief explanation>"}`;
    try {
      return await this.completeJson(prompt, {
        system: 'You are a job matching specialist.',
      });
    } catch {
      return { isMatch: false, matchScore: 0, reason: 'Failed to parse response' };
    }
  }
}
