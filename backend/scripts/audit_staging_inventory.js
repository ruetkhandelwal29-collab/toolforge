import { query } from '../src/config/database.js';

async function runAudit() {
  console.log('Querying Staging Database Inventory via standard pool...');

  const usersCount = await query('SELECT COUNT(*)::int AS count FROM profiles');
  const creatorCount = await query("SELECT COUNT(*)::int AS count FROM profiles WHERE role = 'creator'");
  const adminCount = await query("SELECT COUNT(*)::int AS count FROM profiles WHERE role = 'admin'");
  const regularUserCount = await query("SELECT COUNT(*)::int AS count FROM profiles WHERE role = 'user'");

  const pendingApps = await query("SELECT COUNT(*)::int AS count FROM creator_applications WHERE status = 'pending'");
  const approvedApps = await query("SELECT COUNT(*)::int AS count FROM creator_applications WHERE status = 'approved'");
  const rejectedApps = await query("SELECT COUNT(*)::int AS count FROM creator_applications WHERE status = 'rejected'");

  const draftTools = await query('SELECT COUNT(*)::int AS count FROM tools WHERE is_published = FALSE');
  const moderationTools = await query('SELECT COUNT(*)::int AS count FROM tools WHERE is_published = TRUE AND is_approved = FALSE');
  const publishedTools = await query('SELECT COUNT(*)::int AS count FROM tools WHERE is_published = TRUE AND is_approved = TRUE');
  const totalTools = await query('SELECT COUNT(*)::int AS count FROM tools');

  const executionRecords = await query('SELECT COUNT(*)::int AS count FROM tool_runs');
  const transactionRecords = await query('SELECT COUNT(*)::int AS count FROM transactions');

  console.log('=== INITIAL STAGING DATABASE INVENTORY ===');
  console.log('Total registered profiles:', usersCount.rows[0].count);
  console.log('  - Users with role "user":', regularUserCount.rows[0].count);
  console.log('  - Users with role "creator":', creatorCount.rows[0].count);
  console.log('  - Users with role "admin":', adminCount.rows[0].count);
  console.log('Creator Applications:');
  console.log('  - Pending applications:', pendingApps.rows[0].count);
  console.log('  - Approved applications:', approvedApps.rows[0].count);
  console.log('  - Rejected applications:', rejectedApps.rows[0].count);
  console.log('Tool Catalog:');
  console.log('  - Draft state (is_published = FALSE):', draftTools.rows[0].count);
  console.log('  - Awaiting moderation (is_published = TRUE, is_approved = FALSE):', moderationTools.rows[0].count);
  console.log('  - Approved and published (is_published = TRUE, is_approved = TRUE):', publishedTools.rows[0].count);
  console.log('  - Total tools in database:', totalTools.rows[0].count);
  console.log('Runtime Records:');
  console.log('  - Execution records (tool_runs):', executionRecords.rows[0].count);
  console.log('  - Transaction records:', transactionRecords.rows[0].count);

  process.exit(0);
}

runAudit().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
