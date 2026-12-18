/** Risk class of an action: safe ones run at once; outward ones wait for the owner's confirmation on the board. */
export type CommandRisk = 'safe' | 'outward';

export interface ActionSpec {
  id: string;
  title: string;
  description: string;
  risk: CommandRisk;
  /** Example phrasings shown in Help and used by the parser's suggestions. */
  examples: string[];
  /** Parameter names with a short meaning, for Help and for Claude Desktop. */
  params: Record<string, string>;
}

export interface ParsedCommand {
  actionId: string | null;
  params: Record<string, any>;
  /** 0..1; below 0.5 the board asks before running even a safe action. */
  confidence: number;
  explanation: string;
  suggestions?: string[];
}

export type CommandStatus = 'running' | 'done' | 'failed' | 'pending' | 'rejected';

export interface CommandRecord {
  id: string;
  text: string;
  actionId: string;
  params: Record<string, any>;
  /** What the action will do, in words the owner can confirm. */
  preview: string;
  risk: CommandRisk;
  status: CommandStatus;
  result?: string;
  source: 'board' | 'mcp' | 'api';
  createdAt: string;
  finishedAt?: string;
}
