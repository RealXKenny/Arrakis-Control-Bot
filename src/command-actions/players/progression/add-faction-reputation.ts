import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "faction-reputation");

export { data, execute };


export const groupedAction = { data, execute };
