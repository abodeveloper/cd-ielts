export interface TestData {
  id: number;
  title: string;
  answer_time: number;
}

export interface Reading extends TestData {
  id: number;
  title: string;
  answer_time: number;
  is_view: boolean;
  /** When true, render uploaded HTML and submit via existing reading-answers API. */
  is_html_mode?: boolean;
  html_file?: string | null;
  test_type?: string;
  material: {
    id: number;
    title: string;
    listening_id: string;
    test_type?: string;
    next_test?: string;
    next_test_id?: string | number;
  };
  reading_parts: ReadingPart[];
}

export interface ReadingPart {
  id: number;
  title: string;
  passage_number: number;
  description: string;
  content: string;
  questions: string;
  created_at: string;
  question_numbers: {
    id: string;
    question_number: number;
  }[];
}

export interface Listening extends TestData {
  id: number;
  title: string;
  is_view?: boolean;
  is_html_mode?: boolean;
  html_file?: string | null;
  test_type?: string;
  material?: {
    id?: number;
    title?: string;
    test_type?: string;
    next_test?: string;
    next_test_id?: string | number;
  };
  listening_parts: ListeningPart[];
}

export interface ListeningPart {
  id: number;
  title: string;
  listening_section: number;
  questions: string;
  audio: unknown;
  audioscript: string;
  description: string;
  created_at: string;
  is_script: boolean;
  question_numbers: {
    id: string;
    question_number: number;
  }[];
}

export interface Writing extends TestData {
  id: number;
  title: string;
  answer_time: number;
  is_html_mode?: boolean;
  html_file?: string | null;
  test_type?: string;
  material?: {
    id?: number;
    title?: string;
    test_type?: string;
    next_test?: string;
    next_test_id?: string | number;
  };
  writing_parts: WritingPart[];
}

export interface WritingPart {
  id: number;
  writing_task: number;
  description: string;
  created_at: string;
  writing_questions: {
    id: number;
    question_number: number;
    question: string;
  }[];
}

export type AllTestParts = ReadingPart | ListeningPart | WritingPart;

export interface Speaking {
  id: number;
  title: string;
  test_material: number;
  speaking_parts: SpeakingPart[];
}

export interface SpeakingPart {
  id: number;
  speaking_part: number;
  prep_time: number;
  answer_time: number;
  comment: string;
  description: string;
  question_numbers: {
    id: number;
    question_number: number;
    question: string;
  }[];
}
