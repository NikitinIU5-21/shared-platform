# Notification transports (experimental)

SMTP: use a currently supported, security-reviewed Nodemailer or PHPMailer installed by the application. No mail protocol is implemented here and no version is automatically installed. Node: inject nodemailer.createTransport into createSmtpTransport. PHP: pass a factory returning a fresh PHPMailer instance to Transports::smtp. Only ports 465 (implicit TLS) and 587 (mandatory STARTTLS) are supported. Certificate checks stay enabled; no debug output, attachments, HTML or multi-recipient input. Set host, mailbox, credentials and sender via trusted server configuration or a secret manager, never GitHub or browser input. Ensure SPF, DKIM, DMARC, provider quotas and sending authorization before use. SMTP acceptance does not guarantee delivery.

Telegram: createTelegramTransport (Node fetch) or Transports::telegram (PHP cURL; requires ext-curl for real sends). Uses the official HTTPS sendMessage endpoint, numeric positive chat IDs for private chats, plain text, no parse mode, disabled link preview, content protection, no paid broadcast. A positive numeric ID alone is not proof of a private chat or consent: only send to IDs already bound to the local account by an authenticated bot onboarding flow. The recipient must start the bot first. Do not send verification codes or recovery secrets over this adapter. Content protection cannot prevent all copying. Do not log request URLs: they contain the bot token. Do not forward raw upstream errors. Injected test HTTP implementations must preserve all transport security requirements.

No credentials or real provider calls are included. Tests use mock mail clients and synthetic Telegram responses. No automatic retries or fallback, no bot enrollment, webhook, queue or scheduling. Live credentials, provider library version selection, transport integration tests, abuse limits, recipient authorization and security review remain required. Provider acceptance is not delivery/read confirmation. SMTP/Telegram usage may be subject to provider limits or charges; no paid Telegram broadcasts are enabled.

References:
- https://nodemailer.com/smtp
- https://github.com/PHPMailer/PHPMailer
- https://core.telegram.org/bots/api#sendmessage
