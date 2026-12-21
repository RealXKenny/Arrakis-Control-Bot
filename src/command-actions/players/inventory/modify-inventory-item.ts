import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("inventory", "modify-item");

export { data, execute };


export const groupedAction = { data, execute };
