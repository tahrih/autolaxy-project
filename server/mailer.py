"""E-mails sent by AUTOLAXY: the sign-in link (e-mail sign-in) and the account confirmation link.

Sent through the SMTP server set in server/config.json:
    "smtp": {"host": "smtp.example.com", "port": 587, "security": "starttls", "user": "…", "password": "…",
             "from": "AUTOLAXY <no-reply@example.com>"}
security: "starttls" (port 587), "ssl" (port 465) or "none". Without host and from, no e-mail is sent (server.py: with
dev_login on, the link is shown on the page instead, for testing on this computer).
The texts exist in the four languages of the site; the member's language is used."""
import html
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

LANGS = ("en", "es", "fr", "de")
METHOD = {   # how the member signed in, as the e-mail names it
    "google": {"en": "Google", "es": "Google", "fr": "Google", "de": "Google"},
    "github": {"en": "GitHub", "es": "GitHub", "fr": "GitHub", "de": "GitHub"},
    "email": {"en": "a link sent by e-mail", "es": "un enlace enviado por correo", "fr": "un lien envoyé par e-mail",
              "de": "einen per E-Mail gesendeten Link"},
    "dev": {"en": "the test sign-in", "es": "el inicio de sesión de prueba", "fr": "la connexion de test", "de": "die Test-Anmeldung"},
}
TEXTS = {
    "login": {
        "en": ("Your AUTOLAXY sign-in link", "Hello,", "Use this button to log in to AUTOLAXY. The link works once, for 30 minutes.",
               "Log in to AUTOLAXY", "If you did not ask for it, ignore this e-mail: nobody can log in without this link."),
        "es": ("Tu enlace para entrar en AUTOLAXY", "Hola:", "Usa este botón para entrar en AUTOLAXY. El enlace funciona una sola vez, durante 30 minutos.",
               "Entrar en AUTOLAXY", "Si no lo has pedido, ignora este correo: nadie puede entrar sin este enlace."),
        "fr": ("Votre lien de connexion AUTOLAXY", "Bonjour,", "Utilisez ce bouton pour vous connecter à AUTOLAXY. Le lien fonctionne une seule fois, pendant 30 minutes.",
               "Se connecter à AUTOLAXY", "Si vous ne l’avez pas demandé, ignorez cet e-mail : personne ne peut se connecter sans ce lien."),
        "de": ("Dein Anmeldelink für AUTOLAXY", "Hallo,", "Mit diesem Button meldest du dich bei AUTOLAXY an. Der Link funktioniert einmal, 30 Minuten lang.",
               "Bei AUTOLAXY anmelden", "Wenn du ihn nicht angefordert hast, ignoriere diese E-Mail: Ohne diesen Link kann sich niemand anmelden."),
    },
    "confirm": {
        "en": ("Confirm your AUTOLAXY account", "Hello {name},", "Please confirm your account. Check your name: it is printed on your certificates and cannot be changed once confirmed.",
               "Confirm my account", "The link works for 3 days. If you did not create this account, ignore this e-mail.",
               ("Name", "E-mail", "Signed in with")),
        "es": ("Confirma tu cuenta de AUTOLAXY", "Hola, {name}:", "Confirma tu cuenta. Revisa tu nombre: aparece en tus certificados y no se puede cambiar una vez confirmado.",
               "Confirmar mi cuenta", "El enlace funciona durante 3 días. Si no has creado esta cuenta, ignora este correo.",
               ("Nombre", "Correo electrónico", "Sesión iniciada con")),
        "fr": ("Confirmez votre compte AUTOLAXY", "Bonjour {name},", "Merci de confirmer votre compte. Vérifiez votre nom : il figure sur vos certificats et ne peut plus être modifié une fois confirmé.",
               "Confirmer mon compte", "Le lien fonctionne pendant 3 jours. Si vous n’avez pas créé ce compte, ignorez cet e-mail.",
               ("Nom", "E-mail", "Connecté avec")),
        "de": ("Bestätige dein AUTOLAXY-Konto", "Hallo {name},", "Bitte bestätige dein Konto. Prüfe deinen Namen: Er steht auf deinen Zertifikaten und kann nach der Bestätigung nicht mehr geändert werden.",
               "Mein Konto bestätigen", "Der Link funktioniert 3 Tage lang. Wenn du dieses Konto nicht erstellt hast, ignoriere diese E-Mail.",
               ("Name", "E-Mail", "Angemeldet mit")),
    },
}


def ready(cfg):
    s = cfg.get("smtp") or {}
    return bool(s.get("host") and s.get("from"))


def _lang(lang):
    return lang if lang in LANGS else "en"


def _page(hello, intro, rows, button, link, outro):
    """The HTML version: plain, readable in every mail program (inline styles only)."""
    e = html.escape
    table = "".join(f'<tr><td style="padding:4px 12px 4px 0;color:#5b6b7a">{e(k)}</td><td style="padding:4px 0"><b>{e(v)}</b></td></tr>'
                    for k, v in rows)
    return f"""<!doctype html><html><body style="margin:0;padding:24px;background:#f3f6f8;font-family:Arial,Helvetica,sans-serif;color:#1c232d">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<p style="font-size:20px;font-weight:bold;margin:0 0 18px;letter-spacing:.04em">AUTOLAXY</p>
<p style="margin:0 0 12px">{e(hello)}</p><p style="margin:0 0 16px;line-height:1.5">{e(intro)}</p>
{f'<table style="margin:0 0 18px;font-size:15px">{table}</table>' if rows else ''}
<p style="margin:0 0 20px"><a href="{e(link)}" style="display:inline-block;background:#0f9e86;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">{e(button)}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#5b6b7a;word-break:break-all">{e(link)}</p>
<p style="margin:0;font-size:13px;color:#5b6b7a;line-height:1.5">{e(outro)}</p>
</div></body></html>"""


def login_mail(lang, link):
    subject, hello, intro, button, outro = TEXTS["login"][_lang(lang)]
    text = f"{hello}\n\n{intro}\n{link}\n\n{outro}\n"
    return subject, text, _page(hello, intro, [], button, link, outro)


def confirm_mail(lang, name, email, method, link):
    l = _lang(lang)
    subject, hello, intro, button, outro, labels = TEXTS["confirm"][l]
    hello = hello.format(name=name)
    rows = list(zip(labels, (name, email, (METHOD.get(method) or {}).get(l, method))))
    text = f"{hello}\n\n{intro}\n\n" + "".join(f"{k}: {v}\n" for k, v in rows) + f"\n{button}: {link}\n\n{outro}\n"
    return subject, text, _page(hello, intro, rows, button, link, outro)


def send(cfg, to, subject, text, html_body):
    """Sends one e-mail (raises OSError or smtplib.SMTPException when it fails)."""
    s = cfg["smtp"]
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s["from"], to, subject
    msg["Date"], msg["Message-ID"] = formatdate(localtime=True), make_msgid(domain=s["from"].rsplit("@", 1)[-1].strip("> "))
    msg.set_content(text)
    msg.add_alternative(html_body, subtype="html")
    port = int(s.get("port") or 587)
    security = s.get("security") or ("ssl" if port == 465 else "starttls")
    ctx = ssl.create_default_context()
    if security == "ssl":
        srv = smtplib.SMTP_SSL(s["host"], port, context=ctx, timeout=20)
    else:
        srv = smtplib.SMTP(s["host"], port, timeout=20)
    with srv:
        if security == "starttls":
            srv.starttls(context=ctx)
        if s.get("user"):
            srv.login(s["user"], s.get("password", ""))
        srv.send_message(msg)
