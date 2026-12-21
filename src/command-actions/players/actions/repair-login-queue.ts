import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("actions", "repair-login-queue");

export { data, execute };


export const groupedAction = { data, execute };
