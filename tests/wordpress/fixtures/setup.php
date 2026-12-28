<?php
// Installs WordPress with synthetic accounts and records, and prints the test passwords as JSON.
define('WP_INSTALLING', true);
$_SERVER['HTTP_HOST'] = '127.0.0.1:4280';
require_once '/var/www/html/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';

wp_install('Test clinic', 'admin', 'admin@example.test', false, '', wp_generate_password());
update_option('permalink_structure', '/%postname%/');

$passwords = [];
foreach (['editor', 'author', 'subscriber'] as $role) {
    $id = wp_insert_user(['user_login' => "test-$role", 'user_pass' => wp_generate_password(), 'user_email' => "$role@example.test", 'role' => $role]);
    $passwords[$role] = WP_Application_Passwords::create_new_application_password($id, ['name' => 'test'])[0];
}
for ($i = 1; $i <= 2; $i++) {
    $legacy[] = wp_insert_post([
        'post_type' => 'intent_record',
        'post_status' => 'publish',
        'post_title' => "MOBILE_MONEY UGX 2000$i",
        'meta_input' => [
            'reference' => "HV-MM-170000000000$i", 'method' => 'mobile_money', 'status' => 'pending', 'amount' => "2000$i",
            'currency' => 'UGX', 'donor_email' => "legacy$i@example.test", 'donor_name' => "Legacy Donor $i",
        ],
    ]);
}
echo json_encode(['passwords' => $passwords, 'legacy' => $legacy]);
