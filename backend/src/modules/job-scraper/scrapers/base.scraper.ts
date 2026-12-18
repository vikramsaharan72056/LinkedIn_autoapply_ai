import { Page } from 'playwright';

export interface ScrapedJob {
  title: string;
  company: string;
  location: string;
  salaryRaw: string;
  isRemote: boolean;
  jdText: string;
  applyUrl: string;
  techStack: string[];
}

export abstract class BaseScraper {
  abstract scrape(page: Page, url: string): Promise<ScrapedJob>;

  protected extractTechKeywords(text: string): string[] {
    const techKeywords = [
      'React',
      'ReactJS',
      'Next.js',
      'Vue',
      'Angular',
      'TypeScript',
      'JavaScript',
      'Node.js',
      'NestJS',
      'Express',
      'Fastify',
      'Hapi',
      'Python',
      'Django',
      'FastAPI',
      'Flask',
      'Java',
      'Spring Boot',
      'Kotlin',
      'AWS',
      'GCP',
      'Azure',
      'EC2',
      'Lambda',
      'S3',
      'RDS',
      'Docker',
      'Kubernetes',
      'Terraform',
      'CI/CD',
      'GitHub Actions',
      'PostgreSQL',
      'MySQL',
      'MongoDB',
      'Redis',
      'Elasticsearch',
      'GraphQL',
      'REST',
      'gRPC',
      'Microservices',
      'LangChain',
      'LangGraph',
      'OpenAI',
      'Claude',
      'AI',
      'ML',
      'Shopify',
      'Stripe',
      'Twilio',
      'React Native',
      'Flutter',
      'Android',
      'iOS',
      'Tailwind',
      'CSS',
      'HTML',
    ];

    const found: string[] = [];
    const lowerText = text.toLowerCase();

    for (const kw of techKeywords) {
      if (lowerText.includes(kw.toLowerCase())) {
        found.push(kw);
      }
    }

    return [...new Set(found)];
  }

  protected isRemoteJob(text: string): boolean {
    const remoteKeywords = [
      'remote',
      'work from home',
      'wfh',
      'fully remote',
      'anywhere',
    ];
    const lowerText = text.toLowerCase();
    return remoteKeywords.some((kw) => lowerText.includes(kw));
  }
}
