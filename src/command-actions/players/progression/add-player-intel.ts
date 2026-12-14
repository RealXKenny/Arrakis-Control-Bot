import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "add-intel");

export { data, execute };


export const groupedAction = { data, execute };
