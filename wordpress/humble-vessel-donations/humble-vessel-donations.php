<?php
/**
 * Plugin Name: Humble Vessel Donations
 * Description: Keeps donation records private and lets the website process each donation once.
 * Version: 1.0.0
 * Requires at least: 6.4
 * Requires PHP: 7.4
 *
 * It never edits or deletes donation records. Deactivating it removes the privacy rules,
 * so the website stops accepting donations until it is active again.
 */

defined('ABSPATH') || exit;

const HV_REST_BASE = 'donation-intents';
const HV_LOCK_PREFIX = 'hv_lock_';
const HV_STRING_FIELDS = [
    'currency', 'method', 'status', 'reference', 'phone', 'network', 'locale', 'client_ip', 'notes',
    'donor_email', 'donor_name', 'recurring_cadence', 'merchant_code', 'bank_tx_ref',
    'mm_email_sent', 'swift_email_sent', 'email_state',
];
const HV_NUMBER_FIELDS = ['amount', 'received_ugx'];
const HV_FILTER_FIELDS = ['reference', 'bank_tx_ref', 'method', 'status'];

/** The donation record type, whichever name the site registered it under. */
function hv_donation_type() {
    foreach (get_post_types([], 'objects') as $type) {
        if (($type->rest_base ?: $type->name) === HV_REST_BASE) {
            return $type;
        }
    }
    return null;
}

function hv_can_manage_donations() {
    $type = hv_donation_type();
    return $type && current_user_can($type->cap->edit_others_posts) && current_user_can($type->cap->read_private_posts);
}

// ------------------------------------------------------------------ privacy

/** Removes public pages, search results, feeds and sitemaps for donation records. */
add_filter('register_post_type_args', function ($args, $name) {
    if (($args['rest_base'] ?? $name) !== HV_REST_BASE) {
        return $args;
    }
    return array_merge($args, [
        'public' => false,
        'publicly_queryable' => false,
        'exclude_from_search' => true,
        'show_in_nav_menus' => false,
        'has_archive' => false,
        'rewrite' => false,
        'query_var' => false,
        'show_ui' => $args['show_ui'] ?? true,
        'show_in_rest' => true,
    ]);
}, 999, 2);

add_action('init', function () {
    if (!hv_donation_type()) {
        register_post_type('donation_intent', [
            'label' => 'Donations',
            'rest_base' => HV_REST_BASE,
            'supports' => ['title', 'custom-fields'],
        ]);
    }
    $type = hv_donation_type();
    add_post_type_support($type->name, ['title', 'custom-fields']);

    foreach (array_merge(HV_STRING_FIELDS, HV_NUMBER_FIELDS) as $key) {
        if (registered_meta_key_exists('post', $key, $type->name) || registered_meta_key_exists('post', $key)) {
            continue; // Keep the site's own definition.
        }
        register_post_meta($type->name, $key, [
            'type' => in_array($key, HV_NUMBER_FIELDS, true) ? 'number' : 'string',
            'single' => true,
            'show_in_rest' => true,
            'auth_callback' => 'hv_can_manage_donations',
        ]);
    }

    /** Exact lookups such as ?hv_reference=HV-123, which WordPress search cannot do. */
    add_filter("rest_{$type->name}_query", function ($args, $request) {
        foreach (HV_FILTER_FIELDS as $field) {
            $value = $request->get_param("hv_$field");
            if (is_string($value) && $value !== '') {
                $args['meta_query'][] = ['key' => $field, 'value' => $value];
            }
        }
        return $args;
    }, 10, 2);
}, 999);

/** Only authorised accounts may use the donation REST routes, including for published records. */
add_filter('rest_request_before_callbacks', function ($response, $handler, $request) {
    $type = hv_donation_type();
    if (!$type) {
        return $response;
    }
    $base = '/' . ($type->rest_namespace ?: 'wp/v2') . '/' . HV_REST_BASE;
    $route = $request->get_route();
    if (strcasecmp($route, $base) !== 0 && stripos($route, "$base/") !== 0) {
        return $response;
    }
    return hv_can_manage_donations() ? $response : hv_forbidden();
}, 999, 3);

function hv_forbidden() {
    return new WP_Error('hv_forbidden', 'You are not allowed to view donation records.', [
        'status' => rest_authorization_required_code(),
    ]);
}

/** Stops direct links such as ?p=123 from showing a donation record. */
add_action('template_redirect', function () {
    $type = hv_donation_type();
    if ($type && is_singular($type->name) && !hv_can_manage_donations()) {
        global $wp_query;
        $wp_query->set_404();
        status_header(404);
        nocache_headers();
    }
}, 0);

function hv_records_private() {
    $type = hv_donation_type();
    return $type && !$type->public && !$type->publicly_queryable && $type->exclude_from_search;
}

// -------------------------------------------------------------------- locks

/**
 * Takes a named lock, or returns false if another request holds it.
 * wp_options has a unique index on option_name, so only one INSERT can succeed. An expired lock
 * is replaced only if it still holds the value that was read.
 */
function hv_acquire_lock($name, $owner, $ttl) {
    global $wpdb;
    $option = HV_LOCK_PREFIX . sha1($name);
    $now = time();
    $value = ($now + $ttl) . "|$owner";

    if ($wpdb->query($wpdb->prepare(
        "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')",
        $option,
        $value
    ))) {
        return true;
    }
    $current = $wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", $option));
    if ($current === null || (int) $current > $now) {
        return false;
    }
    return (bool) $wpdb->query($wpdb->prepare(
        "UPDATE {$wpdb->options} SET option_value = %s WHERE option_name = %s AND option_value = %s",
        $value,
        $option,
        $current
    ));
}

/** Only the holder can release a lock. */
function hv_release_lock($name, $owner) {
    global $wpdb;
    return (bool) $wpdb->query($wpdb->prepare(
        "DELETE FROM {$wpdb->options} WHERE option_name = %s AND SUBSTRING_INDEX(option_value, '|', -1) = %s",
        HV_LOCK_PREFIX . sha1($name),
        $owner
    ));
}

function hv_delete_expired_locks() {
    global $wpdb;
    $wpdb->query($wpdb->prepare(
        "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s AND CAST(SUBSTRING_INDEX(option_value, '|', 1) AS UNSIGNED) < %d",
        $wpdb->esc_like(HV_LOCK_PREFIX) . '%',
        time() - HOUR_IN_SECONDS
    ));
}

add_action('rest_api_init', function () {
    $text = function ($pattern) {
        return ['type' => 'string', 'required' => true, 'pattern' => $pattern];
    };
    $identity = ['name' => $text('^[A-Za-z0-9:_-]{1,120}$'), 'owner' => $text('^[A-Za-z0-9-]{16,64}$')];

    register_rest_route('humble-vessel/v1', '/locks', [
        'methods' => 'POST',
        'permission_callback' => 'hv_can_manage_donations',
        'args' => $identity + ['ttl' => ['type' => 'integer', 'required' => true, 'minimum' => 1, 'maximum' => 300]],
        'callback' => function ($request) {
            if (random_int(1, 50) === 1) {
                hv_delete_expired_locks();
            }
            return [
                'acquired' => hv_acquire_lock($request['name'], $request['owner'], $request['ttl']),
                'records_private' => hv_records_private(),
            ];
        },
    ]);

    // POST, because some hosts block DELETE requests.
    register_rest_route('humble-vessel/v1', '/locks/release', [
        'methods' => 'POST',
        'permission_callback' => 'hv_can_manage_donations',
        'args' => $identity,
        'callback' => function ($request) {
            return ['released' => hv_release_lock($request['name'], $request['owner'])];
        },
    ]);

    /** For administrators checking an installation. Contains counts, never donor details. */
    register_rest_route('humble-vessel/v1', '/status', [
        'methods' => 'GET',
        'permission_callback' => 'hv_can_manage_donations',
        'callback' => function () {
            $type = hv_donation_type();
            $fields = get_registered_meta_keys('post', $type->name) + get_registered_meta_keys('post');
            $hidden = array_filter(array_merge(HV_STRING_FIELDS, HV_NUMBER_FIELDS), function ($key) use ($fields) {
                return empty($fields[$key]['show_in_rest']);
            });
            return [
                'record_type' => $type->name,
                'records_private' => hv_records_private(),
                'records' => array_filter(array_map('intval', (array) wp_count_posts($type->name))),
                'fields_missing_from_rest' => array_values($hidden),
            ];
        },
    ]);
});
