import net from "node:net";
import tls from "node:tls";
import nodemailer from "nodemailer";
import { z } from "zod";
import { getErrText } from "../utils/err";

const DEFAULT_CONNECTION_TIMEOUT_MS = 30_000;

export function createDirectSmtpSocket(
  options: {
    host?: string;
    port?: number;
    secure?: boolean;
    tls?: tls.ConnectionOptions;
    connectionTimeout?: number;
  },
  callback: (
    err: Error | null,
    socketOptions?: {
      connection: net.Socket | tls.TLSSocket;
      secured: boolean;
    },
  ) => void,
): void {
  const host = options.host;
  const port = Number(options.port);
  if (!host || !Number.isFinite(port) || port <= 0) {
    callback(new Error("Invalid SMTP host or port"));
    return;
  }

  let settled = false;
  const timeoutMs = options.connectionTimeout ?? DEFAULT_CONNECTION_TIMEOUT_MS;
  const socket: net.Socket | tls.TLSSocket = options.secure
    ? tls.connect({
        ...(options.tls ?? {}),
        host,
        port,
        servername: options.tls?.servername ?? host,
      })
    : net.connect({ host, port });

  const cleanup = () => {
    clearTimeout(timer);
    socket.removeListener(connectEvent, onConnect);
    socket.removeListener("error", onError);
  };

  const finish = (err: Error | null) => {
    if (settled) return;
    settled = true;
    cleanup();
    if (err) {
      socket.destroy();
      callback(err);
      return;
    }
    callback(null, {
      connection: socket,
      secured: Boolean(options.secure),
    });
  };

  const connectEvent = options.secure ? "secureConnect" : "connect";
  const onConnect = () => finish(null);
  const onError = (err: Error) => finish(err);
  const timer = setTimeout(() => {
    finish(new Error(`SMTP connection timeout after ${timeoutMs}ms`));
  }, timeoutMs);

  socket.once(connectEvent, onConnect);
  socket.once("error", onError);
}

export const InputType = z
  .object({
    smtpHost: z.string(),
    smtpPort: z.string(),
    SSL: z.union([z.enum(["true", "false", ""]), z.boolean()]).optional(),
    smtpUser: z.string(),
    smtpPass: z.string(),
    fromName: z.string().optional(),
    to: z.string().refine(
      (val) =>
        val
          .split(",")
          .map((email) => email.trim())
          .every((email) => z.string().email().safeParse(email).success),
      { message: "to should be a comma-separated list of valid emails" },
    ),
    subject: z.string(),
    content: z.string(),
    cc: z
      .string()
      .refine(
        (val) =>
          val === undefined ||
          val === "" ||
          val
            .split(",")
            .map((email) => email.trim())
            .every((email) => z.string().email().safeParse(email).success),
        {
          message:
            "cc should be a comma-separated list of valid emails if provided",
        },
      )
      .optional(),
    bcc: z
      .string()
      .refine(
        (val) =>
          val === undefined ||
          val === "" ||
          val
            .split(",")
            .map((email) => email.trim())
            .every((email) => z.string().email().safeParse(email).success),
        {
          message:
            "bcc should be a comma-separated list of valid emails if provided",
        },
      )
      .optional(),
    attachments: z.string().optional(),
  })
  .transform((data) => {
    return {
      ...data,
      SSL: data.SSL === "true" || data.SSL === true,
    };
  });

export const OutputType = z.object({
  success: z.boolean(),
  messageId: z.string().optional(),
  error: z.string().optional(),
});

export async function tool({
  smtpHost,
  smtpPort,
  SSL,
  smtpUser,
  smtpPass,
  fromName,
  to,
  subject,
  content,
  cc,
  bcc,
  attachments,
}: z.infer<typeof InputType>): Promise<z.infer<typeof OutputType>> {
  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: Number(smtpPort),
    secure: SSL,
    auth: {
      user: smtpUser,
      pass: smtpPass,
    },
    // Connect directly by hostname so workerd/egress handles DNS instead of nodemailer's dns.resolve4 (queryA).
    getSocket: createDirectSmtpSocket,
  } as Parameters<typeof nodemailer.createTransport>[0]);
  try {
    const attachmentsArray = (() => {
      try {
        return JSON.parse(attachments || "[]");
      } catch {
        throw new Error(
          "Attachment format parsing error, please check attachment configuration",
        );
      }
    })();
    // 发送邮件
    const info = await transporter.sendMail({
      from: `"${fromName || "FastGPT"}" <${smtpUser}>`,
      to: to
        .split(",")
        .map((email) => email.trim())
        .join(","),
      cc: cc
        ?.split(",")
        .map((email) => email.trim())
        .join(","),
      bcc: bcc
        ?.split(",")
        .map((email) => email.trim())
        .join(","),
      subject,
      html: content,
      attachments: attachmentsArray || [],
    });
    return {
      success: true,
      messageId: info.messageId,
    };
  } catch (error: any) {
    return {
      success: false,
      error: getErrText(error),
    };
  }
}
