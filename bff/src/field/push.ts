/**
 * Push notifications through Expo's push service (https://exp.host/--/api/v2/push/send), which forwards
 * to FCM and APNs. The phone registers its Expo push token after sign-in. Tokens that Expo reports as
 * DeviceNotRegistered are dropped so they are not retried forever.
 *
 * Failures never fail the request that triggered them: a missed notification is recovered by the app's
 * next sync, which also shows a local notification for new stops.
 */
export type PushMessage = { title: string; body: string; data?: Record<string, unknown> };

export interface Notifier {
  send(tokens: string[], message: PushMessage): Promise<{ sent: number; invalidTokens: string[] }>;
}

export class ExpoPushNotifier implements Notifier {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly endpoint = "https://exp.host/--/api/v2/push/send",
  ) {}

  async send(tokens: string[], message: PushMessage) {
    if (tokens.length === 0) return { sent: 0, invalidTokens: [] };
    const res = await this.fetchFn(this.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(tokens.map((to) => ({ to, sound: "default", priority: "high", channelId: "stops", ...message }))),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Expo push answered ${res.status}`);
    const { data } = (await res.json()) as { data: Array<{ status: "ok" | "error"; details?: { error?: string } }> };
    const invalidTokens = tokens.filter((_, i) => data[i]?.status === "error" && data[i]?.details?.error === "DeviceNotRegistered");
    return { sent: data.filter((d) => d.status === "ok").length, invalidTokens };
  }
}

/** For local runs and tests: records what would have been sent. */
export class RecordingNotifier implements Notifier {
  readonly sent: Array<{ tokens: string[]; message: PushMessage }> = [];
  async send(tokens: string[], message: PushMessage) {
    if (tokens.length) this.sent.push({ tokens, message });
    return { sent: tokens.length, invalidTokens: [] };
  }
}
