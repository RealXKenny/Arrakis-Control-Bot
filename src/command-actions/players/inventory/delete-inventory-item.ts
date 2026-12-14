import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("inventory", "delete-item");

export { data, execute };


export const groupedAction = { data, execute };
