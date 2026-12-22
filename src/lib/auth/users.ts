import "server-only";
import { query, withTransaction } from "@/lib/db/pool";
import { NotFoundError, ValidationError } from "@/lib/modules/integrations";
import { hashPassword, verifyPassword, type Role } from "./password";
import { revokeSessions } from "./session";

/** Account changes. Every change that affects access ends the account's sessions. */

export interface UserUpdate {
  name?: string;
  role?: Role;
  isActive?: boolean;
  password?: string;
}

export async function updateUser(actorId: string, id: string, input: UserUpdate): Promise<void> {
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  await withTransaction(async (client) => {
    // Locking the administrators first makes two parallel demotions run one
    // after the other, so together they cannot remove the last one.
    const admins = await client.query<{ id: string }>(
      `select id from users where role = 'admin' and is_active order by id for update`,
    );
    const found = await client.query<{ role: string; is_active: boolean }>(
      `select role, is_active from users where id = $1 for update`,
      [id],
    );
    const current = found.rows[0];
    if (!current) throw new NotFoundError("User not found.");

    const role = input.role ?? current.role;
    const isActive = input.isActive ?? current.is_active;
    const staysAdmin = role === "admin" && isActive;
    if (id === actorId && (!staysAdmin || input.password)) {
      throw new ValidationError({
        _: input.password
          ? "Change your own password under Account."
          : "You cannot remove your own administrator access.",
      });
    }
    if (!staysAdmin && admins.rows.length === 1 && admins.rows[0].id === id) {
      throw new ValidationError({ _: "The last active administrator must keep that role." });
    }

    await client.query(
      `update users
          set name = coalesce($2, name), role = $3, is_active = $4,
              password_hash = coalesce($5, password_hash), updated_at = now()
        where id = $1`,
      [id, input.name ?? null, role, isActive, passwordHash],
    );
    if (role !== current.role || isActive !== current.is_active || passwordHash) {
      await client.query(`delete from sessions where user_id = $1`, [id]);
    }
  });
}

/** Returns false when the current password is wrong. */
export async function changeOwnPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<boolean> {
  const rows = await query<{ password_hash: string }>(
    `select password_hash from users where id = $1`,
    [userId],
  );
  const stored = rows[0]?.password_hash;
  if (!stored || !(await verifyPassword(currentPassword, stored))) return false;
  await query(`update users set password_hash = $2, updated_at = now() where id = $1`, [
    userId,
    await hashPassword(newPassword),
  ]);
  await revokeSessions(userId);
  return true;
}
