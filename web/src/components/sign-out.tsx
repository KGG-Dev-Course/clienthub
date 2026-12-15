import { logout } from "@/app/(portal)/actions";

/** A real form: signing out works before hydration and without JavaScript. */
export function SignOutButton() {
  return (
    <form action={logout}>
      <button className="btn-link" type="submit">Sign out</button>
    </form>
  );
}
