# The first week with Deskfolk / Java e parë me Deskfolk

[For whoever sets it up](#for-whoever-sets-it-up) · [English](#your-first-week) · [Shqip](#java-juaj-e-parë)

One seller, one Mac, ten real messages. After that week you know whether Deskfolk saves them time, and what to change if not.

---

## For whoever sets it up

**Before you go to their desk**
1. **Choose how Deskfolk gets onto their Mac** (`docs/DEPLOYMENT-MACOS.md`):
   - *With an Apple developer account:* make an installer on your own Mac with `pnpm package:mac`. Ask first whether their Mac has an Apple chip or
     an Intel processor (Apple menu, *About This Mac*). Give it to them with AirDrop. They open it, drag Deskfolk to *Applications* and start it
     there. If macOS asks whether to open an app from the internet, *Open* is right. Two minutes at their desk.
   - *Without one:* build it on their Mac. It needs Git and Node.js there, then `pnpm install` and `pnpm install:mac`. Plan 20 minutes.

   Do not send them a file whose name ends in `-UNSIGNED-DEV`. macOS refuses it, and nobody should learn to click past that.
2. **Decide who writes the replies:** their own Claude app (`docs/CLAUDE-APP-SETUP.md`) or a key from the company (`docs/CLAUDE-SETUP.md`).
   Ask first whether clients' messages may go to Claude, and through which kind of account.
3. **Get their lists:** the current price list and stock list as Excel or CSV, and their clients with e-mail addresses if there is such a list.

**At their desk, about 30 minutes.** Let them use the mouse, and do day one below together. When the first real message comes, say
nothing and watch. Write down where they stop: that is the most useful thing you will learn all week.

**After the week,** look at their ten notes together.
- **Go on with two more sellers** if they opened it without being reminded, at least 8 of 10 replies needed only small changes, and a reply
  took about a third less time than before.
- **Otherwise fix the one thing that stopped them most,** and give it another week. Do not add anything new before that.

---

## Your first week

Deskfolk prepares replies to your clients from your own price and stock lists. You read every reply, and you send it yourself.
**Nothing is ever sent for you.**

**Day one, about 30 minutes, with whoever sets it up**
1. Open Deskfolk. Three short pages ask for your name and signature, who writes your replies, and your price and stock lists.
2. Open *Settings → Notifications and background* and click *Show me one now*. If your Mac asks, allow notifications from Deskfolk. This is how it
   reminds you when a client has not answered.
3. On the first screen, click *Try an example*. Read the reply, then click *Approve and copy*. Nobody receives it. *Remove the example*
   deletes it again.
4. Now a real one. Copy a client's message, with the lines that show who sent it, and paste it on the first screen.

**Every message after that**
1. Paste it and click *Prepare the reply*.
2. Read the reply. Click the link beside a price to see the row in your list. Change what you like, then *Approve and copy*.
3. Paste it into your e-mail, send it, and click *I sent it* in Deskfolk.

**If a reply is not good,** correct it and go on. If that takes longer than writing it yourself, write it yourself and note why. That
helps as much as a good one.

**Note three things for your first ten messages,** on paper or in a spreadsheet:

| Message | Minutes with Deskfolk | Minutes it usually takes | What you changed, or where you got stuck |
|---|---|---|---|
| Lisi Studio, 50 lamps | 3 | 8 | The greeting |

Deskfolk does not time you or report on you. Nobody sees your work unless you show it.

**If you are stuck:** the line at the top of every case says what to click next. You can also type *help* in the message box. The whole guide:
[EMPLOYEE-GUIDE.md](EMPLOYEE-GUIDE.md).

---

## Java juaj e parë

Deskfolk përgatit përgjigje për klientët tuaj nga listat tuaja të çmimeve dhe të stokut. Çdo përgjigje e lexoni ju dhe e dërgoni ju.
**Asgjë nuk dërgohet në emrin tuaj.**

**Dita e parë, rreth 30 minuta, bashkë me personin që e përgatit**
1. Hapni Deskfolk. Tri faqe të shkurtra pyesin për emrin dhe nënshkrimin tuaj, kush i shkruan përgjigjet dhe cilat janë listat tuaja të
   çmimeve dhe të stokut.
2. Hapni *Cilësimet → Njoftimet dhe puna në sfond* dhe klikoni *Ma trego një tani*. Nëse Mac-u ju pyet, lejoni njoftimet nga Deskfolk. Kështu ju
   kujton kur një klient nuk është përgjigjur.
3. Në ekranin e parë klikoni *Provo një shembull*. Lexojeni përgjigjen, pastaj klikoni *Mirato dhe kopjo*. Nuk e merr askush. *Hiq shembullin* e
   fshin sërish.
4. Tani një mesazh i vërtetë. Kopjoni mesazhin e një klienti, bashkë me rreshtat ku shihet kush e dërgoi, dhe ngjiteni në ekranin e parë.

**Çdo mesazh pas kësaj**
1. Ngjiteni dhe klikoni *Përgatit përgjigjen*.
2. Lexojeni përgjigjen. Klikoni lidhjen pranë çmimit për të parë rreshtin në listën tuaj. Ndryshoni çfarë të doni, pastaj *Mirato dhe kopjo*.
3. Ngjiteni në emailin tuaj, dërgojeni dhe klikoni *E dërgova* në Deskfolk.

**Nëse një përgjigje nuk është e mirë,** korrigjojeni dhe vazhdoni. Nëse kjo zgjat më shumë sesa ta shkruani vetë, shkruajeni vetë dhe shënoni
pse. Edhe kjo ndihmon po aq sa një përgjigje e mirë.

**Shënoni tri gjëra për dhjetë mesazhet e para,** në letër ose në një tabelë:

| Mesazhi | Minuta me Deskfolk | Minuta zakonisht | Çfarë ndryshuat, ose ku ngecët |
|---|---|---|---|
| Lisi Studio, 50 llamba | 3 | 8 | Përshëndetjen |

Deskfolk nuk ju mat kohën dhe nuk raporton për ju. Punën tuaj nuk e sheh askush, përveç nëse ia tregoni ju.

**Nëse ngecni:** rreshti në krye të çdo rasti tregon çfarë të klikoni. Mund të shkruani edhe *ndihmë* në kutinë e mesazheve. Udhëzuesi i plotë:
[EMPLOYEE-GUIDE.md](EMPLOYEE-GUIDE.md).
