package com.andreik.messenger.ws;

import com.andreik.messenger.security.KeycloakJwtAuthenticationConverter;
import com.andreik.messenger.user.UserSynchronizer;
import lombok.RequiredArgsConstructor;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class AuthChannelInterceptor implements ChannelInterceptor {

    private final JwtDecoder jwtDecoder;
    private final KeycloakJwtAuthenticationConverter authenticationConverter;
    private final UserSynchronizer userSynchronizer;

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {

        StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);

        if (accessor != null && StompCommand.CONNECT.equals(accessor.getCommand())) {
            String authHeader = accessor.getFirstNativeHeader("Authorization");
            if (authHeader == null || !authHeader.startsWith("Bearer ")) {
                throw new BadCredentialsException("Missing JWT token");
            }
            String token = authHeader.substring(7);
            Jwt jwt = jwtDecoder.decode(token);
            var authentication = authenticationConverter.convert(jwt);
            if (authentication == null) {
                throw new BadCredentialsException("Invalid JWT token");
            }
            userSynchronizer.synchronizeWithIdp(jwt);
            accessor.setUser(authentication);
        }

        return message;
    }
}
