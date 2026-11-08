/** A tiny in-memory Supabase stand-in: auth, profiles, conversations, presets. */

export function createSupabaseMock({ plan = "free" } = {}) {
  const db = { conversations: new Map(), presets: new Map(), profiles: new Map() };
  let issued = 0;
  const sessions = new Map();
  const log = [];
  const users = new Map(); // email -> {id, password}

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  function newSession(user) {
    const token = `tok-${++issued}`;
    sessions.set(token, user.id);
    return {
      access_token: token,
      refresh_token: `ref-${issued}`,
      expires_in: 3600,
      user: { id: user.id, email: user.email },
    };
  }

  const authOf = (init) => {
    const h = init?.headers ?? {};
    const raw = h.Authorization ?? h.authorization ?? "";
    const token = raw.replace(/^Bearer /, "");
    return sessions.get(token) ?? null;
  };

  return {
    db,
    log,
    users,
    seedUser(email, password) {
      const id = `user-${users.size + 1}`;
      users.set(email, { id, password });
      db.profiles.set(id, { id, email, plan, plan_until: null });
      return id;
    },
    /** pretend a conversation already exists on the server */
    seedConversation(owner, conv) {
      db.conversations.set(`${owner}:${conv.id}`, {
        owner,
        conversation_id: conv.id,
        title: conv.title,
        updated_at: conv.updatedAt,
        payload: conv,
      });
    },

    async route(url, init, body) {
      const u = new URL(url);
      if (!u.hostname.includes("supabase")) return null;
      log.push(`${init?.method ?? "GET"} ${u.pathname}${u.search}`);

      if (u.pathname === "/auth/v1/signup") {
        if (users.has(body.email)) return json({ msg: "User already registered" }, 400);
        const id = `user-${users.size + 1}`;
        users.set(body.email, { id, password: body.password });
        db.profiles.set(id, { id, email: body.email, plan: "free", plan_until: null });
        return json(newSession({ id, email: body.email }));
      }

      if (u.pathname === "/auth/v1/token") {
        const grant = u.searchParams.get("grant_type");
        if (grant === "password") {
          const user = users.get(body.email);
          if (!user || user.password !== body.password)
            return json({ error_description: "Invalid login credentials" }, 400);
          return json(newSession({ id: user.id, email: body.email }));
        }
        if (grant === "refresh_token") {
          const id = sessions.get(`tok-${String(body.refresh_token).split("-")[1]}`);
          const rec = [...users.entries()].find(([, v]) => v.id === id);
          if (!rec) return json({ error_description: "Invalid refresh token" }, 400);
          return json(newSession({ id: rec[1].id, email: rec[0] }));
        }
      }

      if (u.pathname === "/auth/v1/logout") return json({});

      const uid = authOf(init);
      if (!uid) return json({ message: "JWT expired" }, 401);

      if (u.pathname === "/rest/v1/profiles") {
        if (init?.method === "POST") return json([], 201);
        return json([db.profiles.get(uid)].filter(Boolean));
      }

      if (u.pathname === "/rest/v1/conversations") {
        if (init?.method === "POST") {
          for (const row of body) db.conversations.set(`${uid}:${row.conversation_id}`, { ...row, owner: uid });
          return json([], 201);
        }
        if (init?.method === "DELETE") {
          const cid = u.searchParams.get("conversation_id")?.replace("eq.", "");
          db.conversations.delete(`${uid}:${cid}`);
          return json([]);
        }
        const rows = [...db.conversations.values()]
          .filter((r) => r.owner === uid)
          .sort((a, b) => b.updated_at - a.updated_at);
        return json(rows);
      }

      if (u.pathname === "/rest/v1/presets") {
        if (init?.method === "POST") {
          db.presets.set(uid, body);
          return json([], 201);
        }
        const row = db.presets.get(uid);
        return json(row ? [{ payload: row.payload }] : []);
      }

      return json({ message: "not found" }, 404);
    },
  };
}
