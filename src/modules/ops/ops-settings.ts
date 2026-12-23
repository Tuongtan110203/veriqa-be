/** How the admin site runs itself: the daily digest and which alerts are sent (platform_settings key `ops`). */
export interface OpsSettings {
  digest: {
    enabled: boolean;
    /** Hour of the day (0–23, in OPS_TIME_ZONE) the digest is sent. */
    hour: number;
  };
  alerts: {
    /** A customer paid. */
    payment: boolean;
    /** Money arrived that no order matched (wrong amount or transfer text). */
    unmatchedPayment: boolean;
    /** AI spending today went past this many US dollars. */
    aiCost: { enabled: boolean; usdPerDay: number };
    /** This many server errors within ten minutes. */
    errors: { enabled: boolean; perTenMinutes: number };
    /** This many failed sign-ins from one address within fifteen minutes. */
    signIns: { enabled: boolean; failedPerIp: number };
  };
}

export const DEFAULT_OPS_SETTINGS: OpsSettings = {
  digest: { enabled: true, hour: 8 },
  alerts: {
    payment: true,
    unmatchedPayment: true,
    aiCost: { enabled: true, usdPerDay: 5 },
    errors: { enabled: true, perTenMinutes: 10 },
    signIns: { enabled: true, failedPerIp: 20 },
  },
};

/** Saved settings over the defaults: a key added later gets its default. */
export function withDefaults(saved: Partial<OpsSettings> | null): OpsSettings {
  const d = DEFAULT_OPS_SETTINGS;
  const a = saved?.alerts;
  return {
    digest: { ...d.digest, ...saved?.digest },
    alerts: {
      payment: a?.payment ?? d.alerts.payment,
      unmatchedPayment: a?.unmatchedPayment ?? d.alerts.unmatchedPayment,
      aiCost: { ...d.alerts.aiCost, ...a?.aiCost },
      errors: { ...d.alerts.errors, ...a?.errors },
      signIns: { ...d.alerts.signIns, ...a?.signIns },
    },
  };
}
