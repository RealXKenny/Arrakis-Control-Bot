import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "keystones-grant-all");

export { data, execute };


export const groupedAction = { data, execute };
