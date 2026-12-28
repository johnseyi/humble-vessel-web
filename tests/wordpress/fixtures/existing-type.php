<?php
// Imitates a site that already has a public donation record type, before the plugin is installed.
add_action('init', function () {
    register_post_type('intent_record', [
        'label' => 'Donation intents',
        'public' => true,
        'show_in_rest' => true,
        'rest_base' => 'donation-intents',
        'supports' => ['title', 'custom-fields'],
    ]);
    foreach (['reference', 'method', 'status', 'amount', 'currency', 'donor_email', 'donor_name'] as $key) {
        register_post_meta('intent_record', $key, ['type' => 'string', 'single' => true, 'show_in_rest' => true]);
    }
});
