import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "add-currency");

export { data, execute };


export const groupedAction = { data, execute };
