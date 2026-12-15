import React, { useEffect } from 'react';
import { BackHandler } from 'react-native';
import {
  BottomSheetModal as BaseBottomSheetModal,
  useBottomSheet,
  type BottomSheetModalProps,
} from '@gorhom/bottom-sheet';

/** Ref type of a sheet, so it can be imported together with the component. */
export type BottomSheetModal = BaseBottomSheetModal;

/**
 * Closes the sheet it is rendered in when Android's back button is pressed. A sheet's content is only
 * mounted while the sheet is open, so this only listens then. The newest listener is asked first, so it
 * goes before the screen's own back handling.
 */
function CloseOnBackPress() {
  const { close } = useBottomSheet();
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close]);
  return null;
}

/**
 * `BottomSheetModal` from @gorhom/bottom-sheet that also closes on Android's back button. The library does
 * not handle that button, so without this a press leaves the screen behind the sheet, or the app.
 * Use this for every sheet the user can close.
 */
export function BottomSheetModal({
  children,
  ...props
}: Omit<BottomSheetModalProps, 'children'> & { children?: React.ReactNode; ref?: React.Ref<BaseBottomSheetModal> }) {
  return (
    <BaseBottomSheetModal {...(props as BottomSheetModalProps)}>
      <CloseOnBackPress />
      {children}
    </BaseBottomSheetModal>
  );
}
