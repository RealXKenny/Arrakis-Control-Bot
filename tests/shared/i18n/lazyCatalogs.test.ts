import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";

import { PhraseBook } from "../../../src/shared/i18n/phraseBook.js";

const execFileAsync = promisify(execFile);

/** #61: language catalogs and the admin game catalogs are read on first use, not when the bot starts. */
describe("language catalogs on first use", () => {
  const rows = [["Please wait.", "Bitte warte.", "Veuillez patienter."], ["Volume set to {0}%.", "Lautstärke auf {0} % gesetzt.", "Volume réglé sur {0} %."]] as const;

  it("reads a catalog only when its language is first used, and only once", () => {
    const ja = vi.fn(() => ({ "Please wait.": "お待ちください。", "Volume set to {0}%.": "音量を {0}% に設定しました。" }));
    const ko = vi.fn(() => ({ "Please wait.": "잠시 기다려 주세요." }));
    const book = new PhraseBook(rows, { ja, ko });
    expect(ja).not.toHaveBeenCalled();

    expect(book.translate("de", "Please wait.")).toBe("Bitte warte.");
    expect(book.loadedLanguages).toEqual(["de"]);
    expect(ja).not.toHaveBeenCalled();

    expect(book.translate("ja", "Volume set to 40%.")).toBe("音量を 40% に設定しました。");
    expect(book.translate("ja", "Please wait.")).toBe("お待ちください。");
    expect(ja).toHaveBeenCalledOnce();
    expect(ko).not.toHaveBeenCalled();
    expect(book.loadedLanguages.sort()).toEqual(["de", "ja"]);
  });

  it("still accepts catalogs given as plain objects", () => {
    const book = new PhraseBook(rows, { es: { "Please wait.": "Espera, por favor." } });
    expect(book.translate("es", "Please wait.")).toBe("Espera, por favor.");
  });

  it("orders equally long templates by their place in the rows, whichever language is loaded first", () => {
    // Both templates match "alpha bravo" with the same fixed length; the first row wins in every language, as in the
    // book before #61, even though the Spanish catalog lists them the other way round.
    const book = new PhraseBook([["{0} bravo", "{0} Bravo-de", "{0} Bravo-fr"], ["alpha {0}", "Alpha-de {0}", "Alpha-fr {0}"]], { es: { "alpha {0}": "Alpha-es {0}", "{0} bravo": "{0} Bravo-es" } });
    expect(book.translate("es", "alpha bravo")).toBe("alpha Bravo-es");
    expect(book.translate("de", "alpha bravo")).toBe("alpha Bravo-de");
  });

  it("loads no language catalog and no game catalog while the bot starts", async () => {
    // A fresh process, like a real start: build the client and load every command, handler, listener and precondition.
    const script = `
      process.env.TOKEN = 't'; process.env.CONSOLE_URL = 'http://console.invalid'; process.env.CONSOLE_API_KEY = 'k';
      process.env.LOG_LEVEL = 'ERROR'; process.env.DISCORD_SHARD_ID = '0';
      const { loadEnvironment } = await import('./dist/src/infrastructure/config/environment.js');
      const { createBotApplication } = await import('./dist/src/client/BotApplication.js');
      const { BOT_PHRASES } = await import('./dist/src/shared/i18n/botPhrases.js');
      const { catalogsLoaded } = await import('./dist/src/modules/players/administration/gameCatalogs.js');
      const { client } = createBotApplication(loadEnvironment(['TOKEN', 'CONSOLE_URL', 'CONSOLE_API_KEY']));
      await Promise.all(['commands', 'interaction-handlers', 'listeners', 'preconditions'].map((store) => client.stores.get(store).loadAll()));
      console.log('LAZY ' + JSON.stringify({ languages: BOT_PHRASES.loadedLanguages, gameCatalogs: catalogsLoaded() }));
      await client.destroy();
      process.exit(0);
    `;
    const { stdout } = await execFileAsync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
    });
    const line = stdout.split("\n").find((entry) => entry.startsWith("LAZY "));
    expect(JSON.parse(line!.slice(5))).toEqual({ languages: [], gameCatalogs: false });
  }, 60_000);
});
