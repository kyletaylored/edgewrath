-- The username is now the public name: an account with a username shows it (as typed) instead of a separate
-- display name. Older renamed accounts fall back to their username, lowercase.
UPDATE accounts SET display_name = username WHERE username IS NOT NULL AND lower(display_name) != username;
