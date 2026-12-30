class SFTP {
  constructor() {
    throw new Error("SFTP is not supported in Worker runtime");
  }
}

module.exports = {
  SFTP,
  OPEN_MODE: {},
  STATUS_CODE: {},
  flagsToString: () => null,
  stringToFlags: () => null,
};
