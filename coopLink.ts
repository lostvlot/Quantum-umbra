import Peer, { type DataConnection } from "peerjs";

export interface CoopLink {
  role: "host" | "guest";
  roomCode: string;
  peerId: string;
  status: string;
  send: (payload: unknown) => void;
  close: () => void;
}

function peerIdFor(roomCode: string, role: "host" | "guest"): string {
  return role === "host" ? `qu-${roomCode}-host` : `qu-${roomCode}-${Math.random().toString(36).slice(2, 8)}`;
}

export function openCoopLink(
  roomCode: string,
  role: "host" | "guest",
  onStatus: (status: string) => void,
  onMessage: (payload: unknown) => void,
): CoopLink {
  const peerId = peerIdFor(roomCode, role);
  const peer = new Peer(peerId, {
    host: "0.peerjs.com",
    port: 443,
    path: "/",
    secure: true,
  });
  const conns: DataConnection[] = [];
  const link: CoopLink = {
    role,
    roomCode,
    peerId,
    status: "signaling",
    send(payload) {
      for (const conn of conns) {
        if (conn.open) conn.send(payload);
      }
    },
    close() {
      for (const conn of conns) conn.close();
      peer.destroy();
    },
  };

  const attach = (conn: DataConnection) => {
    conns.push(conn);
    conn.on("open", () => {
      link.status = "connected";
      onStatus(`Co-op ${role} connected · ${roomCode}`);
    });
    conn.on("data", (data) => onMessage(data));
    conn.on("close", () => onStatus(`Co-op peer left · ${roomCode}`));
  };

  peer.on("open", () => {
    link.status = "waiting";
    onStatus(role === "host" ? `Hosting ${roomCode} · waiting for join` : `Joining ${roomCode}`);
    if (role === "guest") attach(peer.connect(`qu-${roomCode}-host`, { reliable: true }));
  });
  peer.on("connection", (conn) => attach(conn));
  peer.on("error", (err) => {
    link.status = "error";
    onStatus(`Co-op signaling error: ${err.message}`);
  });
  return link;
}
