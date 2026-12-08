export {
  AI_PERSONALITIES,
  PERSONALITY_WEIGHTS,
} from "./personalities.js";
export type { AiPersonality, PersonalityWeights } from "./personalities.js";

export { AI_DIFFICULTIES, DEFAULT_AI_DIFFICULTY, generateAiOrders } from "./generate-orders.js";
export type { AiDifficulty, GenerateAiOrdersInput } from "./generate-orders.js";

export {
  DEFAULT_AI_MUTATORS,
  TOURNAMENT_MUTATORS,
  STARTING_NEUTRAL_TROOPS,
  STARTING_PLAYER_TROOPS,
  bootstrapAiMatch,
  seatsFromPersonalities,
} from "./bootstrap.js";
export type { AiSeat, BootstrapAiMatchInput } from "./bootstrap.js";
