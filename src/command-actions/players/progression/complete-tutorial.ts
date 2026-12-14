import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "tutorial-complete");

export { data, execute };


export const groupedAction = { data, execute };
