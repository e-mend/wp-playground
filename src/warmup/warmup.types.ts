export interface TrustedPhone {
  /** Canonical WhatsApp JID, e.g. "5511999999999@s.whatsapp.net" */
  jid: string;
  /** Raw input the user provided when the number was added */
  input: string;
  addedAt: string;
}

/**
 * Shape of the persisted `data/trusted-phones.json` file. Holds both the
 * trusted recipients and the on/off state so the warmup survives restarts.
 */
export interface TrustedPhonesFile {
  enabled: boolean;
  phones: TrustedPhone[];
  lastRunAt: string | null;
  updatedAt: string;
}

export interface WarmupState {
  enabled: boolean;
  phones: TrustedPhone[];
  lastRunAt: string | null;
  lastRunResult: WarmupRunResult | null;
}

export interface WarmupRunResult {
  ranAt: string;
  attempted: number;
  sent: number;
  failed: number;
  skippedDisabled: boolean;
}
