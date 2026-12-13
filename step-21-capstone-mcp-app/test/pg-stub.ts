// Unit tests never query a database. This stand-in replaces `pg`, which the
// Workers test runtime cannot load, and fails loudly if a test tries to connect.
class Client {
  constructor() {
    throw new Error("Unit tests must not open a database connection.");
  }
}

export default { Client };
