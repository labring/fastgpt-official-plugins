import dns from "node:dns";
import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tool as sendSmtpEmail } from "./src";

describe("smtpEmail direct socket transport", () => {
  const servers: net.Server[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
    );
  });

  it("connects by hostname without calling dns.resolve4 (queryA)", async () => {
    const resolve4Spy = vi.spyOn(dns, "resolve4").mockImplementation((() => {
      throw new Error("dns.resolve4 should not be called");
    }) as typeof dns.resolve4);

    const server = net.createServer((socket) => {
      let inData = false;
      let buffer = "";
      socket.write("220 localhost ESMTP ready\r\n");
      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        if (inData) {
          if (buffer.includes("\r\n.\r\n")) {
            inData = false;
            buffer = "";
            socket.write("250 2.0.0 Ok: queued\r\n");
          }
          return;
        }
        const lines = buffer.split("\r\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("EHLO") || line.startsWith("HELO")) {
            socket.write("250-localhost\r\n250 AUTH PLAIN\r\n");
          } else if (line.startsWith("AUTH PLAIN")) {
            socket.write("235 2.7.0 Authentication successful\r\n");
          } else if (
            line.startsWith("MAIL FROM:") ||
            line.startsWith("RCPT TO:")
          ) {
            socket.write("250 2.1.0 Ok\r\n");
          } else if (line === "DATA") {
            inData = true;
            socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
          } else if (line === "QUIT") {
            socket.write("221 2.0.0 Bye\r\n");
            socket.end();
          }
        }
      });
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as net.AddressInfo;

    const result = await sendSmtpEmail({
      smtpHost: "localhost",
      smtpPort: String(addr.port),
      SSL: false,
      smtpUser: "sender@example.com",
      smtpPass: "secret-pass",
      fromName: "FastGPT",
      to: "recipient@example.com",
      subject: "Test",
      content: "<p>Hello</p>",
    });

    expect(result.success).toBe(true);
    expect(result.messageId).toBeDefined();
    expect(resolve4Spy).not.toHaveBeenCalled();
  });
});
