export interface TriviaQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
}

export interface BulkParseResult {
  questions: TriviaQuestion[];
  errors: string[];
}

const ADJECTIVES = [
  'Cosmic', 'Sunny', 'Velvet', 'Golden', 'Breezy', 'Sparkle',
  'Mighty', 'Clever', 'Jolly', 'Crimson', 'Silver', 'Harbor',
  'Coral', 'Stellar', 'Radiant', 'Gentle',
];

const ANIMALS = [
  'Otter', 'Falcon', 'Panda', 'Dolphin', 'Fox', 'Koala',
  'Penguin', 'Heron', 'Badger', 'Lynx', 'Finch', 'Turtle',
  'Puffin', 'Gazelle', 'Robin', 'Walrus',
];

const BLOCKED_TERMS = [
  'fuck', 'shit', 'bitch', 'asshole', 'cunt', 'dick', 'bastard',
  'slut', 'whore', 'nigger', 'faggot', 'retard', 'porn', 'nazi',
];

export function generateSafeAutoName(seed?: number): string {
  const idxA = typeof seed === 'number' ? Math.abs(seed) % ADJECTIVES.length : Math.floor(Math.random() * ADJECTIVES.length);
  const idxB = typeof seed === 'number' ? Math.abs(seed * 7 + 3) % ANIMALS.length : Math.floor(Math.random() * ANIMALS.length);
  return ADJECTIVES[idxA] + ' ' + ANIMALS[idxB];
}

export function containsProfanity(text: string): boolean {
  const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  return BLOCKED_TERMS.some((w) => normalized.includes(w));
}

export function sanitizeGuestText(text: string, fallback = 'Friendly Guest'): string {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  if (containsProfanity(trimmed)) return fallback;
  return trimmed.slice(0, 120);
}

export function parseBulkTriviaDeck(rawText: string): BulkParseResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const questions: TriviaQuestion[] = [];
  const errors: string[] = [];

  lines.forEach((line, idx) => {
    const parts = line.split('|').map((p) => p.trim()).filter(Boolean);
    if (parts.length < 3) {
      errors.push('Line ' + (idx + 1) + ': expected "Question | Correct | Wrong 1 | Wrong 2 | Wrong 3"');
      return;
    }
    const [prompt, correct, ...wrongs] = parts;
    const options = [correct, ...wrongs.slice(0, 3)];
    const shift = idx % options.length;
    const rotated = options.map((_, i) => options[(i + options.length - shift) % options.length]);
    questions.push({
      id: 'bulk_' + (idx + 1),
      prompt,
      options: rotated,
      correctIndex: shift,
    });
  });

  return { questions, errors };
}

export interface AboutUsFact {
  topic: string;
  answer: string;
  decoy1?: string;
  decoy2?: string;
  decoy3?: string;
}

export function buildAboutUsQuiz(hostLabel: string, facts: AboutUsFact[]): TriviaQuestion[] {
  const cleanHost = hostLabel.trim() || 'Our Hosts';
  const defaultDecoys = ['Paris', 'Midnight Tacos', 'Golden Retriever', 'Karaoke Night', 'Sunday Brunch', 'Road Trip'];
  return facts
    .filter((f) => f.topic.trim() && f.answer.trim())
    .slice(0, 10)
    .map((fact, idx) => {
      const decoys = [
        fact.decoy1?.trim() || defaultDecoys[idx % defaultDecoys.length],
        fact.decoy2?.trim() || defaultDecoys[(idx + 2) % defaultDecoys.length],
        fact.decoy3?.trim() || defaultDecoys[(idx + 4) % defaultDecoys.length],
      ].filter((d) => d.toLowerCase() !== fact.answer.trim().toLowerCase());

      const rawOptions = [fact.answer.trim(), ...decoys.slice(0, 3)];
      const shift = (idx + 1) % rawOptions.length;
      const options = rawOptions.map((_, i) => rawOptions[(i + rawOptions.length - shift) % rawOptions.length]);

      return {
        id: 'about_' + (idx + 1),
        prompt: 'About ' + cleanHost + ': ' + fact.topic.trim() + '?',
        options,
        correctIndex: shift,
      };
    });
}
