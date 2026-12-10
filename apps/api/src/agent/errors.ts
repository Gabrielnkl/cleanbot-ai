export class AgentModelError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentModelError";
  }
}

export class RobotBusyError extends Error {
  constructor() {
    super("Another robot action is already running. Wait for it to finish or pause it first.");
    this.name = "RobotBusyError";
  }
}
