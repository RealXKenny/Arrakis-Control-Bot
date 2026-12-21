import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("actions", "ban-status");

export { data, execute };


export const groupedAction = { data, execute };
