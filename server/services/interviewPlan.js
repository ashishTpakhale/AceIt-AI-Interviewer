export const introductionQuestion = "Can you introduce yourself and tell me what you have been working on?";
export const profileLimits = {
  projects: 20, projectName: 200, techStack: 8, technology: 60, contribution: 200, skills: 20, skill: 200,
};

const slots = [
  ["introduction", "easy", "Ask for a short introduction and a description of current work."],
  ["introduction-claim", "easy", "Explore one specific claim from the introduction. Connect it to stated resume details when relevant. Without an introduction, invite one relevant example without assuming a claim."],
  ["project-explanation", "medium", "Ask what a relevant project or work example was meant to achieve and how it worked.", "Ask about the team's goal, who was involved, and how the candidate explains the work."],
  ["individual-contribution", "medium", "Isolate the candidate's own contribution and its effect.", "Ask what the candidate personally owned and how they coordinated with others."],
  ["project-decision", "medium", "Explore a design decision or a concrete delivery challenge.", "Explore a team decision or delivery challenge and the candidate's role in resolving it."],
  ["fundamentals", "medium", "Test a fundamental concept behind a technology actually mentioned.", "Explore a collaboration practice the candidate used and what made it effective."],
  ["implementation", "medium", "Ask how the candidate implemented, integrated, or validated something using a technology actually mentioned.", "Ask how the candidate put a team decision into practice and checked its results."],
  ["trade-offs", "hard", "Explore the reason for a technology choice, an alternative, and the trade-off.", "Explore how the candidate balanced conflicting priorities or considered alternatives."],
  ["debugging", "hard", "Explore how the candidate would diagnose and verify a failure related to the work discussed.", "Explore how the candidate identified and handled a conflict, setback, or breakdown in communication."],
  ["practical-scenario", "hard", "Pose a challenging, explicitly hypothetical practical scenario grounded in the main project or relevant experience.", "Pose a challenging, explicitly hypothetical behavioral scenario grounded in the main project or relevant experience, focusing on ownership and working with others."],
];

export const objectives = slots.map(([objective]) => objective);

export function interviewPlan(mode) {
  return slots.map(([objective, difficulty, technical, hr = technical], index) => ({
    objective, difficulty, timeLimit: index === slots.length - 1 ? 120 : 90,
    focus: mode === "HR" ? hr : technical,
  }));
}
