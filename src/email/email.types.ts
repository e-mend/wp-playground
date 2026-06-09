export interface EmailPayload {
  to: string;
  subject: string;
  message: string;
}

export interface TwoFactorEmailPayload {
  to: string;
  code: string;
  expiresInMinutes?: number;
}

export interface EmailDeliveryResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
  response?: string;
}

export interface SmtpVerifyResult {
  ok: boolean;
  host: string;
  port: number;
  secure: boolean;
}
