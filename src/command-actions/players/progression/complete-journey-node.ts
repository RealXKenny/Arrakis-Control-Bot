import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "journey-complete");

export { data, execute };


export const groupedAction = { data, execute };
