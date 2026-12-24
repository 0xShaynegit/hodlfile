# Hodlfile

**A crypto portfolio tracker in one HTML file. No account, no server, nothing to install.**

[**Download hodlfile.html**](https://github.com/0xShaynegit/hodlfile/releases/latest/download/hodlfile.html), double-click it, and it opens in your browser.

![Hodlfile showing a total of $62,622, down 7.1% in the past 7 days, with a line graph of the week](docs/total.png)

*Every price in these pictures is made up.*

## Get started

1. Download `hodlfile.html` and open it.
2. Press **Skip for now** to look around with made-up prices, or **Get my free key** to use real ones.
3. For a key, always pick CoinGecko's **free Demo plan ($0)**. Paste the key into the box and press **Save key**.
4. It starts with 1 BTC, 1 ETH, 1 XRP and 1 SOL. Type your own balances in the **Units** column. Type **0** to remove a coin.
5. Bought more, or want a new coin? Use the form under the table. It adds to what you already have.

## What you get

![The holdings table, with a box to type each balance, and the form for adding a coin](docs/holdings.png)

- Your total over 24 hours, 7, 30 and 90 days, and a year, as a line or candles
- A map of your coins, sized by worth and coloured by how they moved
- What moved your total, and how you did against Bitcoin and Ethereum
- Risk over the past year: worst fall, price swings, and how much sits in one coin
- Every day up or down, month by month, how your mix has changed, and which coins move together
- "What if a coin hits your price?"
- USD, EUR, GBP or BTC, in dark or light mode, on a computer or a phone

![More graphs: every day up or down, month by month, how the mix has changed, and coins that move together](docs/graphs.png)

The value graphs show what **today's** units would have been worth in the past. They are not a record of your trades.

## Where your data goes

| | |
|---|---|
| Your coins and key | Encrypted in your own browser |
| Your backup file | Wherever you choose to save it, encrypted with your password |
| Sent to CoinGecko | Your key, the coins you hold and what you search for. Never how many you hold |
| Sent to anyone else | Nothing. The page's own rules block every other address |

There is no analytics, no tracking and no sign-up.

## Keep a file as well

Clearing your browser's site data clears your coins, so keep a file too:

1. Under **Keep a file on this computer**, type a password and choose where to save it.
2. In Chrome and Edge, the file is rewritten every time you press **Save**, or add or remove a coin. The browser may ask you to allow this again after you reopen the page.
3. To get everything back, or to move to another computer, press **Open a saved file** and type the password.

**Write the password down.** Nobody can open the file without it, and there is no reset.

Other browsers, such as Firefox and Safari, can't keep a file updated. There you can save a new copy whenever you change something.

If the file was changed on another computer, Hodlfile tells you and never overwrites it without asking.

## Prices update once a day

Prices update the first time you open the page, then not again for at least 24 hours, however often you refresh. That is about 2 calls a day, plus one per coin the first time. The free Demo plan allows 10,000 a month.

## Good to know

- Use a normal window. A private window forgets everything when you close it.
- Open it in the same browser each time, or bring your file across.
- Only open web page files you trust. In some browsers, one web page file can reach what another has saved.
- Coins that CoinGecko doesn't list can't be added.

## Change it

The page is built from the `source` folder, in plain JavaScript and CSS with no packages. You need [Node.js](https://nodejs.org) only for this step:

```
node source/build.mjs
```

| File | What it does |
|---|---|
| `page.html`, `look.css` | The page and its style |
| `app.js` | Draws the page and handles the buttons |
| `engine.js` | Joins the coin list, prices and saving together |
| `prices.js` | Talks to CoinGecko, with the once-a-day limit |
| `store.js`, `file.js` | Encrypted saving, in the browser and to your file |
| `math.js`, `charts.js`, `more.js` | The sums and the graphs |
| `samples.js` | The made-up prices |

<details>
<summary>How the encryption works</summary>

- **In the browser:** AES-256-GCM, with a key the browser makes and won't export. It is stored in the same browser, so it protects the saved data from being read as plain text, not from someone who can use your computer and open the page.
- **In the file:** AES-256-GCM, with a key made from your password (PBKDF2, SHA-256, 600,000 rounds). A longer password makes it stronger.
- **Layout of the file:** the letters `CPV1`, 16 bytes of salt, 12 bytes that change on every save, then the encrypted data.

This hasn't had an outside security review. It never asks for a wallet, a seed phrase or a private key, so never type one in.

</details>

## Credits and licence

Price data by [CoinGecko](https://www.coingecko.com). Hodlfile is not connected to or endorsed by CoinGecko, and your use of its data falls under its [API terms](https://www.coingecko.com/en/api_terms).

Fonts: [Anybody](https://github.com/Etcetera-Type-Co/Anybody) and [Red Hat Text](https://github.com/RedHatOfficial/RedHatFont), under the [SIL Open Font License](source/fonts/OFL.txt).

The code is under the [MIT licence](LICENSE).

Hodlfile shows numbers. It isn't financial advice, and prices can be late or wrong.
