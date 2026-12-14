import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("equipment", "refuel-vehicle");

export { data, execute };


export const groupedAction = { data, execute };
