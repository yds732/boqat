import { describe, expect, it, vi } from "vitest";
import { cleanReply, createPitchWriter, SYSTEM_PROMPT, type PitchClient } from "./ai";

const clean = () => false;

function clientReturning(response: unknown) {
  const create = vi.fn(async (_body: unknown, _options?: unknown) => response);
  return { client: { beta: { messages: { create } } } as unknown as PitchClient, create };
}

const reply = (text: string) => ({
  stop_reason: "end_turn",
  content: [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "text", text },
  ],
});

describe("cleanReply", () => {
  it("trims the line and strips surrounding quotation marks", () => {
    expect(cleanReply('  "Laundry Rave: dance while it spins."  ', clean)).toBe(
      "Laundry Rave: dance while it spins.",
    );
    expect(cleanReply("“Laundry Rave: dance while it spins.”", clean)).toBe("Laundry Rave: dance while it spins.");
  });

  it("keeps only the first line", () => {
    expect(cleanReply("Laundry Rave: dance while it spins.\n\nHope that helps!", clean)).toBe(
      "Laundry Rave: dance while it spins.",
    );
  });

  it("discards a line over 140 characters", () => {
    expect(cleanReply("x".repeat(141), clean)).toBeNull();
    expect(cleanReply("x".repeat(140), clean)).toBe("x".repeat(140));
  });

  it("discards a line that fails the profanity filter", () => {
    expect(cleanReply("Rude Rave: something rude.", (t) => t.includes("rude"))).toBeNull();
  });

  it("discards an empty reply", () => {
    expect(cleanReply('  ""  ', clean)).toBeNull();
  });
});

describe("pitch writer", () => {
  it("returns the cleaned text block, skipping thinking blocks", async () => {
    const { client } = clientReturning(reply('"Laundry Rave: dance while it spins."\n'));
    const write = createPitchWriter({ client, isProfane: clean });
    expect(await write("Make Week 5 less miserable", "silent disco", "laundry room")).toBe(
      "Laundry Rave: dance while it spins.",
    );
  });

  it("sends the request settings from the spec", async () => {
    const { client, create } = clientReturning(reply("Laundry Rave: dance."));
    await createPitchWriter({ client, isProfane: clean })("Make Week 5 less miserable", "silent disco", "laundry room");
    const [body, options] = create.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>];
    expect(body).toEqual({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      system: SYSTEM_PROMPT,
      output_config: { effort: "high" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [
        {
          role: "user",
          content: 'Challenge: Make Week 5 less miserable\nIngredients: "silent disco" + "laundry room"',
        },
      ],
    });
    expect(body).not.toHaveProperty("thinking");
    expect(options).toEqual({ timeout: 25_000, maxRetries: 0 });
  });

  it("uses the model it is given", async () => {
    const { client, create } = clientReturning(reply("Laundry Rave: dance."));
    await createPitchWriter({ client, isProfane: clean, model: "claude-fable-5-2" })("c", "a", "b");
    expect((create.mock.calls[0][0] as { model: string }).model).toBe("claude-fable-5-2");
  });

  it("returns no line when the model refuses", async () => {
    const { client } = clientReturning({ ...reply("Laundry Rave: dance."), stop_reason: "refusal" });
    expect(await createPitchWriter({ client, isProfane: clean })("c", "a", "b")).toBeNull();
  });

  it("returns no line when the request fails or times out", async () => {
    const create = vi.fn(async () => {
      throw new Error("timed out");
    });
    const client = { beta: { messages: { create } } } as unknown as PitchClient;
    expect(await createPitchWriter({ client, isProfane: clean })("c", "a", "b")).toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("returns no line when the reply has no text block", async () => {
    const { client } = clientReturning({ stop_reason: "end_turn", content: [] });
    expect(await createPitchWriter({ client, isProfane: clean })("c", "a", "b")).toBeNull();
  });
});
