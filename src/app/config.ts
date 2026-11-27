import { z } from "zod";

const modelId = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/);

export const settingsSchema = z
  .object({
    model: modelId.or(z.literal("")),
    simulate: z.boolean(),
    autoRepair: z.boolean(),
    maxAttempts: z.number().int().min(1).max(6),
  })
  .strict();

export function readConfig(env = process.env) {
  const values = z
    .object({
      HOST: z.enum(["localhost", "127.0.0.1", "::1"]).default("127.0.0.1"),
      PORT: z.coerce.number().int().min(1).max(65535).default(3000),
      GEMINI_API_KEY: z.string().trim().default(""),
      GEMINI_MODEL: settingsSchema.shape.model.default(""),
      GEMINI_FALLBACK_MODELS: z
        .string()
        .default("")
        .transform((value) => [
          ...new Set(
            value
              .split(",")
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        ])
        .pipe(z.array(modelId).max(2)),
      GEMINI_TEMPERATURE: z.preprocess(
        (value) =>
          typeof value === "string" && !value.trim() ? undefined : value,
        z.coerce.number().min(0).max(2).optional(),
      ),
      MAX_GENERATION_ATTEMPTS: z.coerce.number().int().min(1).max(6).default(3),
      MAX_BUILD_ATTEMPTS: z.coerce.number().int().min(1).max(4).default(2),
      SIMULATION_ENABLED: z.enum(["true", "false"]).default("true"),
      DATA_DIR: z.string().min(1).default("./data"),
      GENERATED_DIR: z.string().min(1).default("./generated"),
      LOG_LEVEL: z.enum(["info", "error"]).default("info"),
    })
    .safeParse(env);
  if (!values.success)
    throw new Error(
      "Invalid configuration fields: " +
        values.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  return values.data;
}

export type Config = ReturnType<typeof readConfig>;
export type Settings = z.infer<typeof settingsSchema>;
