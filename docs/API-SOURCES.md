# Connecting a company system (for IT)

Deskfolk can read lists such as prices, stock, orders or requests from a company system's API, so employees do not have to
export files. It only reads. Each update becomes a version of an ordinary Library source, so evidence, conflicts, column
meanings and client rules work exactly as they do for files.

**Tested only against a local stand-in so far**, not against a real company system.

## What you need from the system's owner

| Question | What works |
|---|---|
| Address | One HTTPS address per list that answers a GET request with JSON, such as `https://dashboard.example/api/products?active=true` |
| Sign-in | A **read-only** key or service account token, sent as `Authorization: Bearer …` or in a header of its own |
| Rights | Only the lists employees need. Leave out purchase prices, margins and personal data where the system allows it |
| Size | At most 50,000 records and 20 MB per list, answered within 30 seconds |
| Pages | Everything at once, numbered pages (`?page=2`), or a link to the next page in each answer |
| Certificate | Issued by a public authority. A certificate from the company's own authority is not accepted yet |

**Do not use an employee's e-mail and password.** Deskfolk has no field for them on purpose: a person's password can usually
change data, it ends up on every computer, and it stops working when the person leaves. If the system offers only a
sign-in page, ask its developers for a read-only key.

**One key, one view.** Everyone whose computer holds the key can see everything it can read. If sellers may only see their
own clients, the system must issue a key per seller; Deskfolk cannot add that limit.

## Connect

1. *Library → Connect a system*.
2. Enter a name (employees see it as the source of every value), the address, how the key is sent, and the key.
3. **Try it.** Deskfolk shows how many records arrived and sample values. Nothing is stored yet.
   - *Only 50 of 1,240 records arrived*: the list comes in pages. Choose how under *How the list arrives*, then try again.
   - *Which list* appears when an answer holds several.
4. **Connect**, then click *Check columns* on the new source and confirm what each column means, whether prices include VAT,
   and for general tables what clients may see.

Repeat this on each employee's computer. Keys are not part of employee profiles or backups, so after restoring a backup on
another computer the key has to be entered again.

Nested fields appear with a dot: `{"price": {"amount": 18.40}}` becomes the column `price.amount`. Numbers are kept exactly
as the system wrote them. Lists inside a record, such as variants, are left out and reported.

## When data is updated

- On the schedule you choose: every 15 minutes, hourly, every 4 hours, daily, or only by hand. Pausing all automations pauses it.
- Before a reply is prepared, if the last update is more than 5 minutes old and the source has a schedule. If the system does
  not answer within 8 seconds, the earlier copy is used.
- By hand, with *Update now*.

An update that fails, is incomplete, is empty, or has fewer than half the earlier records changes nothing. The earlier copy
stays in use and the Library shows why. *Update now* accepts a list that really has become shorter.

| What changed | What happens to a case |
|---|---|
| Something this case does not use | Nothing. An approval stays valid |
| A value this case uses | Its facts are updated and an approval ends |
| The same, and the assistant's draft is no longer right | The draft is also rewritten. Text the employee edited is kept and checked again |
| Anything, after the reply was sent | Nothing, until the client answers. The case keeps the values it was sent with |

## Messages

| Message | What to do |
|---|---|
| *did not accept the key* | Wrong or expired key, or it may not read this list |
| *answered with a web page* | This is the address of a page for people. Ask for the API address |
| *cannot be reached* | Check the address, the internet connection or the VPN |
| *certificate … not trusted* | The system uses a certificate Deskfolk does not know, or one that has expired |
| *sent Deskfolk on to another address* | Enter the final address. The key never follows a redirect |
| *This address is on another server* | A stored key belongs to its server. Enter the key for the new one |

## Remove or replace a key

*Remove* (the bin) disconnects the system and deletes the key from this computer. To replace a key, open *Change the
connection* and enter the new one. If a computer is lost, revoke the key in the company system; that is the only step that
works without the computer.

## First check with a real system

Use a test system or a key with little access.

1. Connect it and compare five records with the system itself, including one with decimals.
2. Compare the number of records with the system's own count.
3. Change one price in the system, click *Update now*, and check that a draft using it changes and its approval ends.
4. Switch off the VPN and update: the earlier copy must stay, with the reason shown.
5. In the system's own log, check that only GET requests arrived.
