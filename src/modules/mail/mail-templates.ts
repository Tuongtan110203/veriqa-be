import type { MailMessage } from './mailer';

/** All email copy lives here, so services only pick a template and pass data. */
export const MailTemplates = {
  verificationCode: (
    to: string,
    name: string,
    code: string,
    ttlMin: number,
  ): MailMessage => ({
    to,
    subject: `${code} is your Veriqa verification code`,
    text: `Hi ${name},\n\nYour verification code is ${code}. It expires in ${ttlMin} minutes.`,
  }),

  passwordReset: (
    to: string,
    name: string,
    link: string,
    ttlMin: number,
  ): MailMessage => ({
    to,
    subject: 'Reset your Veriqa password',
    text:
      `Hi ${name},\n\nReset your password with this link (valid for ${ttlMin} minutes):\n${link}\n\n` +
      `If you didn't ask for this, ignore this email.`,
  }),

  workspaceInvitation: (
    to: string,
    inviterName: string,
    workspaceName: string,
    link: string,
    ttlDays: number,
  ): MailMessage => ({
    to,
    subject: `${inviterName} invited you to ${workspaceName} on Veriqa`,
    text:
      `${inviterName} invited you to join the "${workspaceName}" workspace on Veriqa.\n\n` +
      `Accept the invitation (valid for ${ttlDays} days):\n${link}`,
  }),
};
