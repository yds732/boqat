// The shape of script.json, so the game code and the Writer agree.

export interface Question {
  round: 1 | 2 | 3;
  text: string;
  /** Audio file name in public/audio/voice, without the folder. */
  audio?: string;
}

export interface Line {
  text: string;
  /** Audio file name in public/audio/voice, without the folder. */
  audio?: string;
}

export interface QuestionCard {
  text: string;
  /** Priya's answer when the judge jumps in too early. */
  neverMind: string;
  /** Priya's sharp, specific answer when the judge waits. */
  sharpAnswer: string;
}

export interface Script {
  questions: Question[];
  /** Stall lines, played in escalating order within a round. */
  stallLines: {
    safe: Line[];
    gettingThin: Line[];
    risky: Line[];
    desperate: Line[];
  };
  supervisorLines: {
    patienceLow: Line[];
    movesOn: Line[];
    caught: Line[];
    won: Line[];
    theWait: Line[];
  };
  /** Cards the judge reads aloud in Supervisor mode. */
  questionCards: QuestionCard[];
}
