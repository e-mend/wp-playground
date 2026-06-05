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
  mailbox: string;
  uid?: number;
  uidValidity?: number;
  seq?: number;
}
