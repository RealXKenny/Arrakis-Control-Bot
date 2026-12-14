import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("reset", "clean-inventory");

export { data, execute };


export const groupedAction = { data, execute };
