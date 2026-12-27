import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { generateWorkspaceKeys } from '../../cloudflare/sgw/crypto.mjs';
import { secret } from '../../scripts/integration/database.mjs';

export async function fixtures({ sql }, stack, workspaces) {
  const users = {};
  const password = secret();
  const hash = await hashPassword(password);
  const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
  for (const individual of [false, true]) {
    const ws = workspaces[Number(individual)];
    // workspaceLogin passes sessionWorkspaceId to Better Auth setActive.
    const org = ws;
    const category = individual ? 'individual' : 'workspace';
    await stack.keys.put(ws, JSON.stringify(await generateWorkspaceKeys(stack.kek, ws)));
    sql(`begin;
      insert into better_auth.organization (id, name, slug, "createdAt")
        values ('${org}', 'Local ${category}', 'local-${category}', now());
      insert into public.workspaces (id, name, slug, status, better_auth_organization_id)
        values ('${ws}', 'Local ${category}', 'local-${category}', 'suspended', '${org}');
      insert into public.workspace_policies(workspace_id, account_category, plan_code, max_admins, max_items, max_borrowers)
        values ('${ws}', '${category}', ${individual ? "'individual_monthly'" : 'null'}, 5, 500, 500);
      insert into public.sgw_workspace_key_lifecycle(workspace_id,state) values ('${ws}','active');
      select public.initialize_empty_workspace_borrower_encryption('${ws}');
      update public.workspaces set status='active' where id='${ws}';
      commit;`);
    for (const role of individual ? ['individual_account'] : ['workspace_admin', 'tenant_account']) {
      const id = randomUUID();
      const email = role + '@example.test';
      sql(`insert into public.profiles(id,workspace_id,role,auth_email,is_active)
        values ('${id}','${ws}','${role}','${email}',true);`);
      sql(`select public.better_auth_create_user('${id}','${id}','${randomUUID()}','${email}',
        'Local Operator','user',${quote(hash)},'${ws}','${randomUUID()}','${role}');`, { sensitive: true });
      if (role === 'workspace_admin') sql(`update public.workspaces set primary_admin_profile_id='${id}' where id='${ws}';`);
      users[role] = { email, password, id, ws, role };
    }
    for (const [index, mode] of ['all', 'restricted', 'restricted'].entries()) {
      const id = randomUUID();
      const code = 'STU-10' + index;
      const response = await fetch(stack.sgw + '/v1/crypto/encrypt', {
        method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + stack.gatewaySecret },
        body: JSON.stringify({ workspace_id: ws, id, payload: { username: 'Local Borrower ' + index, borrower_id: code },
          index_fields: { borrower_id: code } }),
      });
      if (!response.ok) throw new Error('Fixture encryption failed ' + response.status);
      const record = await response.json();
      sql(`insert into public.borrowers(id,workspace_id,access_mode,encrypted_data,nonce,auth_tag,key_version,borrower_id_hash)
        values ('${id}','${ws}','${mode}',${quote(record.ciphertext)},${quote(record.nonce)},${quote(record.auth_tag)},1,${quote(record.borrower_id_hash)});`);
      if (!individual && index === 1) sql(`insert into public.borrower_access_grants(borrower_id,profile_id)
        values ('${id}','${users.tenant_account.id}');`);
      if (index === 0) {
        sql(`insert into public.items(workspace_id,name,barcode,status,checked_out_by,checked_out_at,deleted_at) values
          ('${ws}','Camera','ITEM-1','available',null,null,null),
          ('${ws}','Projector','ITEM-2','checked_out','${id}',now(),null),
          ('${ws}','Retired','ITEM-3','available',null,null,now());`);
        for (const user of Object.values(users)) if (user.ws === ws) user.borrower = id;
      } else {
        const item = randomUUID();
        sql(`insert into public.items(id,workspace_id,name,barcode,status,access_mode)
          values ('${item}','${ws}','Restricted','LOCKED-${index}','available','restricted');`);
        if (!individual && index === 1) sql(`insert into public.item_access_grants(item_id,profile_id)
          values ('${item}','${users.tenant_account.id}');`);
      }
    }
  }
  return users;
}
