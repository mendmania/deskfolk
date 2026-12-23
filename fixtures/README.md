# Fixtures

Every file here is fictional. Companies, people, prices, stock levels and order numbers are invented for
demonstrations and automated tests. The `.example` domain is reserved and cannot receive mail.

The file contents are specified by the product brief and are asserted on byte-for-byte by tests — do not
"tidy" them.

`sales/cmimorja.csv`, `sales/stoku.csv` and `operations/porosite.csv` are not from the brief. They are written the way
company exports in Kosovo and Albania often look: a title above the header, semicolons, decimal commas, Albanian column
names, a purchase price beside two selling prices, and a planned (not confirmed) delivery date.
`general/kerkesat.csv` (support requests that belong to different clients, with internal notes) and `general/garancia.csv`
(a warranty table with an internal margin column) test lookups for teams beyond sales and orders.
`sales/klientet.csv` is a client list with the usual flaws: two people at one company, a missing name, an unreadable
address, a look-alike company name and a private note that must not be stored.
`example/` is the Albanian version of the sales inquiry with its price and stock list. *Try an example* uses it in Albanian offices, and
`sales/inquiry.txt`, `prices.csv` and `stock.csv` in English ones. The app moves the dates from 21 December 2026 to the current day and
replaces "Arta" with the employee's first name, so keep both.
