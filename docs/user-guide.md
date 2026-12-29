# Shopping with Pantry

Start or join a trip in Nextcloud Pantry on your phone, then open Pantry from the app menu on your watch. If you like, you can also assign Pantry to a Quick Launch button in your watch settings. Both open the same trip.

First time? Follow [installation and sign-in](installation.md).

## The shopping list

Wait for **Select to add**, check the highlighted product and press **Select** to add it to the cart. **Up** and **Down** move between products; aisle headings are not selectable. Up to three items are shown at a time. The store and confirmed progress remain visible.

Use distinct presses about 0.7–1 second apart and wait for the highlight to move. A rapid second tap or a press spanning a page change can be ignored to avoid selecting the wrong item. The watch can queue up to three changes, including one in flight; yellow shows the pending count and last requested item. You can continue browsing while waiting. A pending item is not confirmed until the result is acknowledged; green and a pulse indicate a confirmed change.

Press **Back** for the menu. Choose **Cart review**, highlight an eligible item and press **Select** to return it to the list. In a read-only or locked view, Select refreshes rather than changes the cart. Checkout and finishing the trip stay on the phone.

## Undo

Use **Back → Undo [name]** for your last eligible watch addition. You can also hold **Select** once all additions are confirmed. Undo does not reverse a return.

On a shared trip, check with the other shopper if you've both handled the same item. If they put it back and add it again, Pantry may not distinguish their addition from yours. Undo could remove their pick.

While additions are pending, the named menu option can cancel an unsent pick or request Undo after a sent pick is confirmed. If the row says **Wait**, let the watch finish. If the result is uncertain, check the phone before choosing again; see [troubleshooting](troubleshooting.md).

## Shared trips

Join or start the trip in Pantry on the phone. When **Shared trip** appears, read the warning and press **Up: allow shared**, or **Back: cancel**. This approval is for this trip and connection, not a saved preference; neither choice changes Pantry. The cart and active store are shared, so other shoppers see your changes and a store switch affects everyone.

![Shared shopping list with a tomato selected](screenshots/list.png) ![The tomato in the shared cart](screenshots/cart.png) ![Confirming whether to return the tomato to the shared list](screenshots/return.png)

To return an item, open **Back → Cart review**, select an item from the current store, and check its name, quantity and store on **Return to shared list?** Press **Select** again to confirm, or **Back** to cancel. You can return another shopper's item, but not one from a different store.

If someone switches stores as you add an item, it can end up in the wrong store's cart. Agree on when to switch, avoid changing the same item at the same time and use **Back → Refresh** when in doubt.

## Planned stores

On an eligible multi-store route, choose **Back → Switch store**, browse with Up/Down, then press Select on the named destination. Back cancels. Selecting the current store does nothing. The watch reloads the list and cart after a switch; it never advances or finishes a trip automatically. Switching is unavailable on combined, one-store, storeless or read-only trips and while edits are pending or unresolved.

On **Store clear**, wait for the shortcut hint. With exactly two planned stops, short Select switches to the named other store; with three or more it opens the picker, where a separate Select chooses the stop. **All collected** has no shortcut, but the Back menu can still offer the picker. Long Select remains reserved for Undo.

![Market is clear and the watch offers to switch to Bakery](screenshots/clear.png) ![Store picker with Bakery highlighted for everyone on the trip](screenshots/stores.png)

## Refresh and access

The watch refreshes on launch, reconnect, **Back → Refresh**, and after about 60 seconds idle while open, connected and shopping. Idle refresh waits while a button is held, a menu or confirmation is open, or an edit is pending. Phone changes can therefore take longer than a minute to appear, especially while busy or offline. A successful edit uses the last validated view; it does not independently check for other people's changes.

**Disconnect** keeps the saved login. To remove it, use **Forget saved sign-in → Forget and disconnect** in phone settings and revoke the app password in Nextcloud when appropriate. For errors and older view-only logins, see [troubleshooting](troubleshooting.md).
