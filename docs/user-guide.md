# Shopping with Pantry

Start or join a trip in Nextcloud Pantry on your phone, then open Pantry from the app menu on your watch. If you like, you can also assign Pantry to a Quick Launch button in your watch settings. Both open the same trip.

First time? Follow [installation and sign-in](installation.md).

## The shopping list

**Up** and **Down** move between products, skipping the aisle headings. The watch shows up to three products at a time. At Market, **5 left** means five products still to pick up at this store. The six bananas count as one product.

![Shopping list at Market with six bananas selected and five products left](screenshots/list.png) ![Avocados, 2 pcs. One ripe for today, one for the weekend.](screenshots/item-note.png) ![Cart at Market with bananas, avocados and Greek yogurt](screenshots/cart.png)

- **Add an item:** Wait for **Select to add**, check the highlighted product and press **Select** briefly. Give the highlight time to move. A rapid second tap or a press spanning a page change can be ignored. Aim for 0.7–1 second between presses.
- **Read a note:** Hold **Select** for about 650 ms on a product in the list or cart. Release it to read the full name, quantity and any notes. Use **Up** and **Down** for more text, then **Back** to return to that product. This doesn't change the cart. If you see **Cached details only**, some information may be missing.
- **Check the cart:** Choose **Back → Cart review**. The cyan header distinguishes the cart from the shopping list. To put an eligible item back, highlight it and press **Select**. On a shared trip, [confirm the return](#shared-trips). To resume shopping, choose **Back → Shopping list**. Each view remembers its own selection. If you see **Selection changed**, check the new highlight before pressing Select.

In a view-only list, a short press of **Select** refreshes instead of editing the cart.

You can keep browsing with up to three additions pending. **Adding** or **Queued** turns yellow if you're still waiting. A green **Got** message confirms the addition. If the watch says **Add not confirmed**, [check the cart before retrying](troubleshooting.md#a-change-may-have-happened).

## Undo

Use **Back → Undo [name]** for your last eligible watch addition. Holding **Select** opens details instead. Undo does not reverse a return.

On a shared trip, check with the other shopper if you've both handled the same item. If they put it back and add it again, Pantry may not distinguish their addition from yours. Undo could remove their pick.

While additions are pending, the named menu option can cancel an unsent pick or request Undo after a sent pick is confirmed. If the row says **Wait**, let the watch finish. If the result is uncertain, check the phone before choosing again; see [troubleshooting](troubleshooting.md).

## Shared trips

Join or start the trip in Pantry on the phone. When **Shared trip** appears, read the warning and press **Up: allow shared**, or **Back: cancel**. This approval is for this trip and connection, not a saved preference; neither choice changes Pantry. The cart and active store are shared, so other shoppers see your changes and a store switch affects everyone.

To return an item, open **Back → Cart review**, select an item from the current store, and check its name, quantity and store on **Return to shared list?** Press **Select** again to confirm, or **Back** to cancel. You can return another shopper's item, but not one from a different store.

If someone switches stores as you add an item, it can end up in the wrong store's cart. Agree on when to switch, avoid changing the same item at the same time and use **Back → Refresh** when in doubt.

## Planned stores

On an eligible multi-store route, choose **Back → Switch store**, browse with Up/Down, then press Select on the named destination. Back cancels. Selecting the current store does nothing. The watch reloads the list and cart after a switch; it never advances or finishes a trip automatically. Switching is unavailable on combined, one-store, storeless or read-only trips and while edits are pending or unresolved.

**Store clear** means there are no products left at this stop, but other stores still have items. Wait for the shortcut hint. With two eligible stops, press **Select** to switch to the other store shown on screen. With three or more, press **Select** to open the picker and **Select** again to choose a stop. If switching is unavailable, the watch offers a refresh instead.

![Market has zero items left. The watch offers to switch everyone to Bakery.](screenshots/clear.png) ![All collected at Bakery. Finish on phone.](screenshots/all-collected.png)

When you see **All collected**, wait for **Select: view cart** and press **Select** to review the trip's cart. In view-only mode a short press refreshes instead. You can still use **Back → Switch store** if available. Finish the trip and check out on your phone.

## Refresh and access

Pantry refreshes when you open it or reconnect. On both solo and shared trips, it also refreshes automatically after about 60 seconds of inactivity while you're connected and shopping. Leave the list or cart open and it keeps checking. Choose **Back → Refresh** to check sooner.

This isn't a fixed one-minute schedule. Scrolling restarts the timer. Holding a button, reading item details, opening a menu or confirmation, or waiting for an edit pauses automatic refresh. If you keep shopping, someone else's changes can take longer than a minute to appear. Adding an item doesn't fetch their changes.

**Disconnect** keeps the saved login. To remove it, use **Forget saved sign-in → Forget and disconnect** in phone settings and revoke the app password in Nextcloud when appropriate. For errors and older view-only logins, see [troubleshooting](troubleshooting.md).
