import "server-only";
import Mixpanel from "mixpanel";

const token = process.env.MIXPANEL_TOKEN;
const client = token ? Mixpanel.init(token) : null;

export type MixpanelProperties = Record<
  string,
  string | number | boolean | null | undefined
>;

/**
 * Server-side Mixpanel tracking.
 * Billing must never fail just because analytics failed, so this helper logs
 * errors and resolves instead of throwing.
 */
export async function trackMixpanel(
  distinctId: string | undefined,
  eventName: string,
  properties: MixpanelProperties = {},
): Promise<void> {
  if (!client || !distinctId) return;

  await new Promise<void>((resolve) => {
    client.track(
      eventName,
      {
        distinct_id: distinctId,
        ...properties,
      },
      (error) => {
        if (error) {
          console.error(`[Mixpanel] ${eventName} failed`, error);
        }
        resolve();
      },
    );
  });
}
